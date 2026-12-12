import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, GroupRole, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { GroupMemberCheckinService } from '../src/modules/group/group-member-checkin.service';
import { GroupMemberAudioAccessService } from '../src/modules/group/group-member-audio-access.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorCode } from '../src/common/errors/error-codes';

jest.setTimeout(30_000);
describe('M11-BE-01 member checkin summary against PostgreSQL', () => {
  const db = new PrismaClient();
  const service = new GroupMemberCheckinService(db as unknown as PrismaService);
  const storage = {
    head: jest.fn().mockResolvedValue({ sizeBytes: 100, mimeType: 'audio/mp4' }),
    accessUrl: jest.fn().mockImplementation(() => ({
      url: 'https://example.test/signed-audio',
      expiresAt: new Date(Date.now() + 60_000),
    })),
  };
  const audioAccess = new GroupMemberAudioAccessService(
    db as unknown as PrismaService,
    storage as unknown as StorageGateway,
  );
  const owner = randomUUID(),
    member = randomUUID(),
    target = randomUUID();
  const groupId = randomUUID(),
    activityId = randomUUID(),
    personalId = randomUUID();
  const submissionId = randomUUID(),
    personalSubmissionId = randomUUID();
  const oldBook = randomUUID(),
    currentBook = randomUUID();
  const firstVersion = randomUUID(),
    secondVersion = randomUUID();
  const uploadId = randomUUID(),
    fileId = randomUUID();
  const submittedAt = new Date('2026-11-17T04:00:00Z');

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [owner, member, target].map((id) => ({ id, openid: `m11-be01-${id}` })),
    });
    await db.group.create({ data: { id: groupId, ownerId: owner, name: '管理读书圈' } });
    await db.groupMember.createMany({
      data: [
        {
          groupId,
          userId: owner,
          role: GroupRole.OWNER,
          joinedAt: new Date('2026-11-01T00:00:00Z'),
        },
        {
          groupId,
          userId: member,
          role: GroupRole.MEMBER,
          joinedAt: new Date('2026-11-01T00:00:00Z'),
        },
        {
          groupId,
          userId: target,
          role: GroupRole.MEMBER,
          joinedAt: new Date('2026-11-01T00:00:00Z'),
        },
      ],
    });
    await db.activity.createMany({
      data: [
        {
          id: activityId,
          ownerId: owner,
          groupId,
          type: ActivityType.CHECKIN,
          status: ActivityStatus.PUBLISHED,
          title: '圈读',
          startAt: submittedAt,
        },
        {
          id: personalId,
          ownerId: target,
          type: ActivityType.CHECKIN,
          status: ActivityStatus.PUBLISHED,
          title: '个人读',
          startAt: submittedAt,
        },
      ],
    });
    await db.activityRule.create({
      data: {
        activityId,
        frequencyType: 'DAILY',
        contentRule: { minimumContentTypes: 1 },
        allowViewOthers: false,
      },
    });
    await db.book.createMany({
      data: [oldBook, currentBook].map((id) => ({
        id,
        title: `书-${id}`,
        createdByUserId: target,
      })),
    });
    await db.checkinSubmission.createMany({
      data: [
        {
          id: submissionId,
          activityId,
          userId: target,
          targetDate: new Date('2026-11-17'),
          submittedAt,
          currentVersion: 2,
          idempotencyKey: `m11-${submissionId}`,
          requestHash: 'a'.repeat(64),
        },
        {
          id: personalSubmissionId,
          activityId: personalId,
          userId: target,
          targetDate: new Date('2026-11-17'),
          submittedAt,
          idempotencyKey: `m11-${personalSubmissionId}`,
          requestHash: 'b'.repeat(64),
        },
      ],
    });
    await db.checkinSubmissionVersion.createMany({
      data: [
        {
          id: firstVersion,
          submissionId,
          versionNo: 1,
          bookId: oldBook,
          bookTitle: '旧书',
          changeType: 'CREATE',
          createdBy: target,
        },
        {
          id: secondVersion,
          submissionId,
          versionNo: 2,
          bookId: currentBook,
          bookTitle: '现书',
          changeType: 'EDIT',
          createdBy: target,
        },
        {
          submissionId: personalSubmissionId,
          versionNo: 1,
          changeType: 'CREATE',
          createdBy: target,
        },
      ],
    });
    await db.uploadSession.create({
      data: {
        id: uploadId,
        ownerId: target,
        activityId,
        batchId: randomUUID(),
        requestKey: `m11-${uploadId}`,
        requestHash: 'c'.repeat(64),
        bucket: 'local-private',
        objectKey: `uploads/${target}/${activityId}/${uploadId}.m4a`,
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100n,
        category: 'AUDIO',
        status: 'UPLOADED',
        expiresAt: new Date('2026-12-01'),
        uploadedAt: submittedAt,
      },
    });
    await db.file.create({
      data: {
        id: fileId,
        uploadSessionId: uploadId,
        ownerId: target,
        activityId,
        bucket: 'local-private',
        objectKey: `uploads/${target}/${activityId}/${uploadId}.m4a`,
        originalName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 100n,
        category: 'AUDIO',
        status: 'BOUND',
        auditStatus: 'PASSED',
        uploadedAt: submittedAt,
        audioDurationMs: 4500,
      },
    });
    await db.submissionFile.create({
      data: { submissionVersionId: secondVersion, fileId, position: 0 },
    });
  });

  afterAll(async () => {
    await db.groupManagementLog.deleteMany({ where: { groupId, action: 'AUDIO_PREVIEW_GRANTED' } });
    await db.submissionFile.deleteMany({ where: { fileId } });
    await db.file.deleteMany({ where: { id: fileId } });
    await db.uploadSession.deleteMany({ where: { id: uploadId } });
    await db.checkinSubmissionVersion.deleteMany({
      where: { submissionId: { in: [submissionId, personalSubmissionId] } },
    });
    await db.checkinSubmission.deleteMany({
      where: { id: { in: [submissionId, personalSubmissionId] } },
    });
    await db.book.deleteMany({ where: { id: { in: [oldBook, currentBook] } } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.deleteMany({ where: { id: { in: [activityId, personalId] } } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.deleteMany({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: [owner, member, target] } } });
    await db.$disconnect();
  });

  it('filters on the current book and returns current-version duration without audio IDs', async () => {
    const base = { page: 1, pageSize: 20 };
    expect((await service.list(owner, groupId, target, { ...base, bookId: oldBook })).total).toBe(
      0,
    );
    const page = await service.list(owner, groupId, target, {
      ...base,
      bookId: currentBook,
      status: 'VALID',
    });
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      bookId: currentBook,
      bookTitle: '现书',
      recordingCount: 1,
      totalAudioDurationMs: 4500,
      status: 'VALID',
      audioAvailable: true,
    });
    expect((await service.list(owner, groupId, target, { ...base, status: 'DELETED' })).total).toBe(
      0,
    );
    const detail = await service.detail(owner, groupId, submissionId);
    expect(detail).toMatchObject({
      recordingCount: 1,
      totalAudioDurationMs: 4500,
      audioAvailable: true,
    });
    expect(detail.audios).toEqual([{ fileId, durationMs: 4500, canPlay: true }]);
    expect(JSON.stringify(detail)).not.toContain('signed-audio');
  });

  it('grants only current, valid group audio and records every signed access without the URL', async () => {
    const first = await audioAccess.grant(owner, groupId, submissionId, fileId, 'm11-audio-1');
    expect(first).toMatchObject({ fileId, durationMs: 4500, mode: 'PREVIEW' });
    expect(first.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    const log = await db.groupManagementLog.findFirst({
      where: { groupId, action: 'AUDIO_PREVIEW_GRANTED', requestId: 'm11-audio-1' },
    });
    expect(log).toMatchObject({ actorId: owner, targetUserId: target });
    expect(JSON.stringify(log)).not.toContain(first.url);
    await expect(
      audioAccess.grant(member, groupId, submissionId, fileId, 'm11-denied-member'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      audioAccess.grant(owner, groupId, personalSubmissionId, fileId, 'm11-denied-personal'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      audioAccess.grant(owner, groupId, submissionId, randomUUID(), 'm11-denied-file'),
    ).rejects.toMatchObject({ status: 404 });
    await db.checkinSubmission.update({
      where: { id: submissionId },
      data: { status: 'DELETED', deletedAt: new Date() },
    });
    await expect(
      audioAccess.grant(owner, groupId, submissionId, fileId, 'm11-denied-deleted'),
    ).rejects.toMatchObject({ status: 409 });
    await db.checkinSubmission.update({
      where: { id: submissionId },
      data: { status: 'VALID', deletedAt: null },
    });
    storage.head.mockResolvedValueOnce({ sizeBytes: 101, mimeType: 'audio/mp4' });
    await expect(
      audioAccess.grant(owner, groupId, submissionId, fileId, 'm11-denied-object'),
    ).rejects.toMatchObject({ status: 409 });
    storage.head.mockRejectedValueOnce(
      new AppException(ErrorCode.SERVICE_UNAVAILABLE, '存储暂不可用', 503),
    );
    await expect(
      audioAccess.grant(owner, groupId, submissionId, fileId, 'm11-storage-timeout'),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      await db.groupManagementLog.count({ where: { groupId, action: 'AUDIO_PREVIEW_GRANTED' } }),
    ).toBe(1);
  });

  it('allows an ACTIVE admin when allowViewOthers is false and a former member only for in-tenure history', async () => {
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { role: 'ADMIN' },
    });
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: target } },
      data: { status: 'LEFT', leftAt: new Date('2026-11-18T00:00:00Z') },
    });
    const grant = await audioAccess.grant(
      member,
      groupId,
      submissionId,
      fileId,
      'm11-admin-former-member',
    );
    expect(grant.mode).toBe('PREVIEW');
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: target } },
      data: { leftAt: new Date('2026-11-16T00:00:00Z') },
    });
    await expect(
      audioAccess.grant(member, groupId, submissionId, fileId, 'm11-outside-tenure'),
    ).rejects.toMatchObject({ status: 404 });
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: target } },
      data: { status: 'ACTIVE', leftAt: null },
    });
    await db.groupMember.update({
      where: { groupId_userId: { groupId, userId: member } },
      data: { role: 'MEMBER' },
    });
  });

  it('rejects ordinary members and personal activity IDOR', async () => {
    await expect(service.detail(member, groupId, submissionId)).rejects.toMatchObject({
      status: 403,
    });
    await expect(service.detail(owner, groupId, personalSubmissionId)).rejects.toMatchObject({
      status: 404,
    });
  });
});
