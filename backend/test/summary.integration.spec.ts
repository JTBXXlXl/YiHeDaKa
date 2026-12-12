import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import {
  SummaryDimension,
  SummaryField,
  SummaryScope,
  SummarySort,
} from '../src/modules/statistics/summary.dto';
import { SummaryService } from '../src/modules/statistics/summary.service';

describe('M5-BE-05 summaries against PostgreSQL', () => {
  const db = new PrismaClient();
  const audit = new AuditService(db as unknown as PrismaService);
  const service = new SummaryService(db as unknown as PrismaService, audit);
  const ownerId = randomUUID();
  const memberA = randomUUID();
  const memberB = randomUUID();
  const outsiderId = randomUUID();
  const groupId = randomUUID();
  const activityId = randomUUID();
  const date = '2026-11-15';
  const range = { from: date, to: date, page: 1, pageSize: 20 };
  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [ownerId, memberA, memberB, outsiderId].map((id, i) => ({
        id,
        openid: `summary-${id}`,
        nickname: `成员${i}\n测试`,
      })),
    });
    await db.group.create({
      data: {
        id: groupId,
        ownerId,
        name: '统计群',
        members: { create: { userId: ownerId, role: 'OWNER', status: 'ACTIVE' } },
      },
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        groupId,
        type: 'CHECKIN',
        title: '阅读\n活动',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-14T00:00:00Z'),
        timezone: 'Asia/Shanghai',
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: {
          create: [ownerId, memberA, memberB].map((userId, i) => ({
            userId,
            role: i ? ('PARTICIPANT' as const) : ('OWNER' as const),
            status: 'ACTIVE' as const,
            joinedAt: new Date('2026-11-14T00:00:00Z'),
          })),
        },
      },
    });
    await db.userActivityDailyStat.create({
      data: {
        activityId,
        userId: ownerId,
        statDate: new Date(`${date}T00:00:00Z`),
        required: true,
        completed: true,
        validSubmissionCount: 2,
        currentStreak: 1,
        firstSubmittedAt: new Date('2026-11-15T01:00:00Z'),
      },
    });
    await db.userPhoneBinding.create({
      data: {
        userId: memberA,
        countryCode: '86',
        phoneCiphertext: 'encrypted-fixture',
        phoneHash: 'a'.repeat(64),
        phoneMasked: '138****1234',
        source: 'WECHAT_DYNAMIC_CODE',
      },
    });
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { targetId: activityId } });
    await db.summaryPreset.deleteMany({ where: { ownerId } });
    await db.userPhoneBinding.deleteMany({ where: { userId: memberA } });
    await db.userActivityDailyStat.deleteMany({ where: { activityId } });
    await db.userActivityMonthlyStat.deleteMany({ where: { activityId } });
    await db.userActivityYearlyStat.deleteMany({ where: { activityId } });
    const userIds = [ownerId, memberA, memberB, outsiderId];
    await db.userGlobalStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userWeeklyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.userMonthlyReadingStat.deleteMany({ where: { userId: { in: userIds } } });
    await db.globalLeaderboardParticipation.deleteMany({ where: { userId: { in: userIds } } });
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } });
    await db.activity.delete({ where: { id: activityId } });
    await db.groupMember.deleteMany({ where: { groupId } });
    await db.group.delete({ where: { id: groupId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });
  it('reconciles overview, member and date counts including missing fact days', async () => {
    expect(await service.overview(ownerId, activityId, range)).toMatchObject({
      participantCount: 3,
      requiredDays: 3,
      completedDays: 1,
      submissionCount: 2,
    });
    const members = await service.byMember(
      ownerId,
      activityId,
      { ...range, sort: SummarySort.COMPLETED_DESC },
      'summary-test',
    );
    expect(members.total).toBe(3);
    expect(members.items[0].userId).toBe(ownerId);
    expect(members.items[1]).not.toHaveProperty('phoneMasked');
    const dates = await service.byDate(ownerId, activityId, range);
    expect(dates.items[0]).toMatchObject({
      requiredMembers: 3,
      completedMembers: 1,
      incompleteMembers: 2,
    });
    const activities = await service.byActivity(ownerId, groupId, range);
    expect(activities.items[0]).toMatchObject({ activityId, completedDays: 1 });
  });
  it('requires owner scope for reads and separately audits masked phone', async () => {
    await expect(service.overview(outsiderId, activityId, range)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.byActivity(outsiderId, groupId, range)).rejects.toMatchObject({
      status: 404,
    });
    const result = await service.byMember(
      ownerId,
      activityId,
      { ...range, includeMaskedPhone: true },
      'summary-sensitive',
    );
    expect(result.items.find((m) => m.userId === memberA)?.phoneMasked).toBe('138****1234');
    expect(
      await db.auditLog.count({
        where: { actorId: ownerId, action: 'SUMMARY_MASKED_PHONE_READ', targetId: activityId },
      }),
    ).toBe(1);
  });
  it('truncates text stably and sanitizes nicknames', async () => {
    const result = await service.text(ownerId, activityId, { date, maxNames: 1 });
    expect(result.omittedCount).toBe(1);
    expect(result.incompleteCount).toBe(2);
    expect(result.text).toContain('……等 2 人');
    expect(result.text).not.toContain('阅读\n活动');
  });
  it('reflects reversed daily facts after delete, restore or void without stale counts', async () => {
    await db.userActivityDailyStat.update({
      where: {
        activityId_userId_statDate: {
          activityId,
          userId: ownerId,
          statDate: new Date(`${date}T00:00:00Z`),
        },
      },
      data: { completed: false, validSubmissionCount: 0 },
    });
    try {
      expect(await service.overview(ownerId, activityId, range)).toMatchObject({
        completedDays: 0,
        submissionCount: 0,
      });
    } finally {
      await db.userActivityDailyStat.update({
        where: {
          activityId_userId_statDate: {
            activityId,
            userId: ownerId,
            statDate: new Date(`${date}T00:00:00Z`),
          },
        },
        data: { completed: true, validSubmissionCount: 2 },
      });
    }
  });
  it('enforces preset scope, idempotency and conflicting content', async () => {
    const input = {
      scopeType: SummaryScope.ACTIVITY,
      scopeId: activityId,
      name: '成员报表',
      dimension: SummaryDimension.MEMBER,
      fields: [SummaryField.NICKNAME, SummaryField.COMPLETED_DAYS],
      filters: { from: date, to: date },
      sort: SummarySort.COMPLETED_DESC,
    };
    const first = await service.savePreset(ownerId, input);
    const second = await service.savePreset(ownerId, input);
    expect(first.id).toBe(second.id);
    expect((await service.presets(ownerId)).items).toHaveLength(1);
    await expect(
      service.savePreset(ownerId, { ...input, fields: [SummaryField.NICKNAME] }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(service.savePreset(outsiderId, { ...input, name: '越权' })).rejects.toMatchObject({
      status: 404,
    });
  });
  it('hides a sensitive preset after the caller loses its independent permission', async () => {
    const preset = await service.savePreset(ownerId, {
      scopeType: SummaryScope.ACTIVITY,
      scopeId: activityId,
      name: '脱敏字段',
      dimension: SummaryDimension.MEMBER,
      fields: [SummaryField.PHONE_MASKED],
    });
    await db.group.update({ where: { id: groupId }, data: { ownerId: memberA } });
    try {
      expect((await service.presets(ownerId)).items.some((item) => item.id === preset.id)).toBe(
        false,
      );
      await expect(
        service.byMember(
          ownerId,
          activityId,
          { ...range, includeMaskedPhone: true },
          'summary-revoked',
        ),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await db.group.update({ where: { id: groupId }, data: { ownerId } });
    }
  });
});
