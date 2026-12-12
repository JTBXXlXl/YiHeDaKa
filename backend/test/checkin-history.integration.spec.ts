import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ActivityStatus, ActivityType, PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { FileService } from '../src/modules/file/file.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { HistoryScope } from '../src/modules/checkin/checkin-history.dto';

describe('M4-BE-04 checkin history against PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const files = {
    assertBindable: jest.fn().mockResolvedValue(undefined),
    assertRetainedMediaSupported: jest.fn(),
  } as unknown as FileService;
  const checkin = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const lifecycle = new CheckinLifecycleService(client, files, audit, outbox, allowContentSafety);
  const history = new CheckinHistoryService(client);
  const createCheckin = (...args: Parameters<CheckinService['create']>) =>
    checkin.create(
      { ...args[0], title: args[0].title ?? '测试打卡' },
      args[1],
      args[2],
      args[3],
      args[4],
    );
  const ownerId = randomUUID();
  const submitterId = randomUUID();
  const viewerId = randomUUID();
  const outsiderId = randomUUID();
  const activityId = randomUUID();
  const users = [ownerId, submitterId, viewerId, outsiderId];

  beforeAll(async () => {
    await db.$connect();
    for (const id of users) await db.user.create({ data: { id, openid: `history-${id}` } });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: ActivityType.CHECKIN,
        title: '日历史活动',
        startAt: new Date(Date.now() - 86_400_000),
        status: ActivityStatus.PUBLISHED,
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailySubmissionLimit: 10,
            allowViewOthers: true,
            contentRule: {
              text: { enabled: true, required: false, maxLength: 5000 },
              image: { enabled: false, required: false, maxCount: 9 },
              file: { enabled: false, required: false, maxCount: 5 },
              location: { enabled: true, required: false, maxCount: 1 },
              minimumContentTypes: 1,
            },
          },
        },
        members: {
          create: [
            { userId: ownerId, role: 'OWNER', status: 'ACTIVE' },
            { userId: submitterId, status: 'ACTIVE' },
            { userId: viewerId, status: 'ACTIVE' },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    const submissions = await db.checkinSubmission.findMany({
      where: { activityId },
      select: { id: true, versions: { select: { id: true } } },
    });
    const ids = submissions.map((item) => item.id);
    const versionIds = submissions.flatMap((item) => item.versions.map((version) => version.id));
    await db.checkinOperation.deleteMany({ where: { submissionId: { in: ids } } });
    await db.checkinStatusAudit.deleteMany({ where: { submissionId: { in: ids } } });
    await db.submissionLocation.deleteMany({ where: { submissionVersionId: { in: versionIds } } });
    await db.submissionFile.deleteMany({ where: { submissionVersionId: { in: versionIds } } });
    await db.checkinSubmissionVersion.deleteMany({ where: { id: { in: versionIds } } });
    await db.checkinSubmission.deleteMany({ where: { id: { in: ids } } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    await db.userGlobalStat.deleteMany({ where: { userId: { in: users } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: users } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: users } } });
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((item) => item.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: eventIds } } });
    await db.auditLog.deleteMany({ where: { targetId: { in: ids } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('keeps multiple same-day records, old snapshots and stable pagination', async () => {
    const first = await createCheckin(
      {
        activityId,
        text: '旧正文',
        location: {
          latitude: 23.1,
          longitude: 113.2,
          source: 'CHOOSE_LOCATION',
          name: '旧地点',
          address: '旧地址',
          capturedAt: new Date().toISOString(),
        },
      },
      submitterId,
      `create-${randomUUID()}`,
      'req_history_first',
    );
    const second = await createCheckin(
      { activityId, text: '第二条' },
      submitterId,
      `create-${randomUUID()}`,
      'req_history_second',
    );
    await lifecycle.edit(
      first.id,
      submitterId,
      `edit-${randomUUID()}`,
      {
        title: '新版标题',
        text: '新正文',
        location: {
          latitude: 23.2,
          longitude: 113.3,
          source: 'CURRENT_LOCATION',
          name: '新地点',
          address: '新地址',
          capturedAt: new Date().toISOString(),
        },
      },
      'req_history_edit',
    );
    const date = first.targetDate;
    const days = await history.days(submitterId, {
      scope: HistoryScope.OWN,
      page: 1,
      pageSize: 20,
    });
    expect(days.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ date, recordCount: 2 })]),
    );
    const page1 = await history.day(submitterId, date, {
      scope: HistoryScope.OWN,
      page: 1,
      pageSize: 1,
    });
    const page2 = await history.day(submitterId, date, {
      scope: HistoryScope.OWN,
      page: 2,
      pageSize: 1,
    });
    expect(page1.total).toBe(2);
    expect(new Set([page1.items[0].id, page2.items[0].id])).toEqual(new Set([first.id, second.id]));
    const filtered = await history.day(submitterId, date, {
      scope: HistoryScope.OWN,
      page: 1,
      pageSize: 20,
      activityId: randomUUID(),
    });
    expect(filtered.total).toBe(0);
    const detail = await history.detail(submitterId, first.id);
    expect(detail.version.contentText).toBe('新正文');
    expect(detail.version.title).toBe('新版标题');
    expect(detail.version.location).toHaveProperty('latitude', 23.2);
    const versions = await history.versions(submitterId, first.id, { page: 1, pageSize: 20 });
    expect(versions.items.map((item) => item.contentText)).toEqual(['新正文', '旧正文']);
    expect((await history.version(submitterId, first.id, 1)).location).toHaveProperty(
      'address',
      '旧地址',
    );
  });

  it('filters other records by active membership and removes exact location', async () => {
    const first = await db.checkinSubmission.findFirstOrThrow({
      where: { activityId, userId: submitterId },
      orderBy: { submittedAt: 'asc' },
      include: { versions: { where: { versionNo: 2 } } },
    });
    const date = first.targetDate.toISOString().slice(0, 10);
    const visible = await history.day(viewerId, date, {
      scope: HistoryScope.VISIBLE,
      page: 1,
      pageSize: 20,
    });
    expect(visible.total).toBe(2);
    const detail = await history.detail(viewerId, first.id);
    expect(detail.version.location).toHaveProperty('name', '新地点');
    expect(detail.version.location).not.toHaveProperty('latitude');
    expect(detail.version.location).not.toHaveProperty('address');
    expect((await history.detail(ownerId, first.id)).version.location).toHaveProperty('latitude');
    await expect(history.detail(outsiderId, first.id)).rejects.toMatchObject({ status: 404 });
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: false } });
    await expect(history.detail(viewerId, first.id)).rejects.toMatchObject({ status: 404 });
    expect(await history.detail(ownerId, first.id)).toHaveProperty('id', first.id);
    await db.activityRule.update({ where: { activityId }, data: { allowViewOthers: true } });
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: viewerId } },
      data: { status: 'LEFT' },
    });
    await expect(history.detail(viewerId, first.id)).rejects.toMatchObject({ status: 404 });
    expect(
      (await history.day(viewerId, date, { scope: HistoryScope.VISIBLE, page: 1, pageSize: 20 }))
        .total,
    ).toBe(0);
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: submitterId } },
      data: { status: 'LEFT' },
    });
    expect(
      (await history.day(submitterId, date, { scope: HistoryScope.OWN, page: 1, pageSize: 20 }))
        .total,
    ).toBe(2);
    expect(await history.detail(submitterId, first.id)).toHaveProperty('id', first.id);
  });

  it('rejects nonexistent, invalid dates and hides deleted records from other members', async () => {
    await expect(history.detail(viewerId, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(
      history.day(submitterId, '2026-02-30', { scope: HistoryScope.OWN, page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      history.days(submitterId, {
        scope: HistoryScope.OWN,
        page: 1,
        pageSize: 20,
        from: '2026-12-01',
        to: '2026-11-01',
      }),
    ).rejects.toMatchObject({ status: 400 });
    const row = await db.checkinSubmission.findFirstOrThrow({
      where: { activityId, userId: submitterId },
      orderBy: { submittedAt: 'desc' },
    });
    await lifecycle.changeStatus(
      row.id,
      submitterId,
      `delete-${randomUUID()}`,
      'DELETE',
      {},
      'req_history_delete',
    );
    await db.activityMember.update({
      where: { activityId_userId: { activityId, userId: viewerId } },
      data: { status: 'ACTIVE' },
    });
    await expect(history.detail(viewerId, row.id)).rejects.toMatchObject({ status: 404 });
    expect(await history.detail(submitterId, row.id)).toHaveProperty('status', 'DELETED');
  });
});
