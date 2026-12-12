import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { FileService } from '../src/modules/file/file.service';
import { DailyFactService } from '../src/modules/statistics/daily-fact.service';

describe('visible check-in text safety', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const location = {
    latitude: 31.2,
    longitude: 121.5,
    source: 'CHOOSE_LOCATION' as const,
    name: '用户填写的地点名',
    address: '仅本人和活动发起人可见的地址',
    capturedAt: new Date().toISOString(),
  };

  function setup() {
    const transaction = jest.fn();
    const assertTextAllowed = jest
      .fn()
      .mockImplementation((_user: string, _scene: number, text: string) =>
        text === location.name || text === '不合规原因'
          ? Promise.reject(new Error('risky'))
          : Promise.resolve(),
      );
    const findUnique = jest.fn().mockResolvedValue({
      userId,
      status: 'VALID',
      submittedAt: new Date(),
      deletedAt: null,
      activity: { ownerId: userId },
    });
    const activityFindUnique = jest.fn().mockResolvedValue({
      type: 'CHECKIN',
      status: 'PUBLISHED',
      group: null,
      members: [{ status: 'ACTIVE' }],
      rule: {},
      startAt: new Date(Date.now() - 60_000),
      endAt: null,
    });
    const db = {
      checkinSubmission: { findUnique },
      activity: { findUnique: activityFindUnique },
      checkinOperation: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: transaction,
    } as unknown as PrismaService;
    const deps = [
      db,
      {} as FileService,
      {} as AuditService,
      {} as OutboxService,
      { assertTextAllowed } as unknown as ContentSafetyService,
      {} as DailyFactService,
    ] as const;
    return {
      create: new CheckinService(...deps),
      lifecycle: new CheckinLifecycleService(...deps),
      assertTextAllowed,
      transaction,
      findUnique,
      activityFindUnique,
    };
  }

  it('rejects a location name before creating a check-in', async () => {
    const { create, assertTextAllowed, transaction, findUnique } = setup();
    findUnique.mockResolvedValue(null);
    await expect(
      create.create({ activityId: id, title: '打卡', location }, userId, 'stablekey', 'request'),
    ).rejects.toThrow('risky');
    const nameCall = assertTextAllowed.mock.calls.find(
      ([, , value]) => value === location.name,
    ) as unknown as unknown[];
    expect(nameCall.slice(0, 3)).toEqual([userId, 3, location.name]);
    expect(nameCall[3]).toMatchObject({
      kind: 'CHECKIN_SUBMISSION',
      targetId: id,
      snapshot: { creationKey: 'stablekey', activityId: id },
    });
    expect(assertTextAllowed).not.toHaveBeenCalledWith(userId, 3, location.address);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not send text to WeChat for a missing or unauthorized activity', async () => {
    const { create, findUnique, activityFindUnique, assertTextAllowed, transaction } = setup();
    findUnique.mockResolvedValue(null);
    activityFindUnique.mockResolvedValue(null);
    await expect(
      create.create({ activityId: id, title: '打卡' }, userId, 'stablekey', 'request'),
    ).rejects.toMatchObject({ status: 404 });
    activityFindUnique.mockResolvedValue({
      type: 'CHECKIN',
      status: 'PUBLISHED',
      group: null,
      members: [],
      rule: {},
      startAt: new Date(Date.now() - 60_000),
      endAt: null,
    });
    await expect(
      create.create({ activityId: id, title: '打卡' }, userId, 'stablekey2', 'request'),
    ).rejects.toMatchObject({ status: 404 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not send text to WeChat before the activity opens', async () => {
    const { create, findUnique, activityFindUnique, assertTextAllowed, transaction } = setup();
    findUnique.mockResolvedValue(null);
    activityFindUnique.mockResolvedValue({
      type: 'CHECKIN',
      status: 'PUBLISHED',
      group: null,
      members: [{ status: 'ACTIVE' }],
      rule: {},
      startAt: new Date(Date.now() + 60_000),
      endAt: null,
    });
    await expect(
      create.create({ activityId: id, title: '打卡' }, userId, 'stablekey', 'request'),
    ).rejects.toMatchObject({ status: 409 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects an edit reason before updating a visible version', async () => {
    const { lifecycle, transaction } = setup();
    await expect(
      lifecycle.edit(id, userId, 'stablekey', { reason: '不合规原因' }, 'request'),
    ).rejects.toThrow('risky');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a status reason before writing the operation', async () => {
    const { lifecycle, transaction } = setup();
    await expect(
      lifecycle.changeStatus(id, userId, 'stablekey', 'VOID', { reason: '不合规原因' }, 'request'),
    ).rejects.toThrow('risky');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not send an unauthorized edit or void reason to WeChat', async () => {
    const { lifecycle, findUnique, assertTextAllowed, transaction } = setup();
    findUnique.mockResolvedValue({
      userId: 'another-user',
      status: 'VALID',
      submittedAt: new Date(),
      deletedAt: null,
      activity: { ownerId: 'another-user' },
    });
    await expect(
      lifecycle.edit(id, userId, 'stablekey', { reason: '不合规原因' }, 'request'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      lifecycle.changeStatus(id, userId, 'stablekey2', 'VOID', { reason: '不合规原因' }, 'request'),
    ).rejects.toMatchObject({ status: 404 });
    expect(assertTextAllowed).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});
