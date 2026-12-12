import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { GroupJoinPolicy, GroupVisibility, InviteTargetType, PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { ActivityService } from '../src/modules/activity/activity.service';
import { InviteService } from '../src/modules/invite/invite.service';
import { InviteCarrierService } from '../src/modules/invite/invite-carrier.service';
import { RedisInviteCarrierStore } from '../src/modules/invite/invite-carrier.store';
import type { WechatShareGateway } from '../src/modules/invite/wechat-share.gateway';

describe('M2-BE-05 carrier integration against PostgreSQL and Redis', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const activities = new ActivityService(
    client,
    new GroupActivityAccessService(client, groups),
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const invites = new InviteService(client, groups, activities, audit, outbox);
  const config = {
    get: (key: keyof EnvironmentVariables) =>
      (
        ({
          QUEUE_PREFIX: 'easyhe-test',
          REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
          REDIS_PORT: Number(process.env.REDIS_PORT ?? 6379),
          REDIS_DB: Number(process.env.REDIS_DB ?? 0),
          REDIS_PASSWORD: process.env.REDIS_PASSWORD ?? '',
          INVITE_PAGE_PATH: 'pages/invite/index',
        }) as Partial<EnvironmentVariables>
      )[key],
  } as ConfigService<EnvironmentVariables, true>;
  const store = new RedisInviteCarrierStore(config);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
  const generateUrlLink = jest.fn(() => Promise.resolve('https://wxaurl.cn/integration'));
  const generateMiniCode = jest.fn((page: string, scene: string) => {
    void page;
    void scene;
    return Promise.resolve(png);
  });
  const gateway = { generateUrlLink, generateMiniCode } as WechatShareGateway;
  const carriers = new InviteCarrierService(config, client, invites, gateway, store);
  const users: string[] = [];
  const groupIds: string[] = [];
  const inviteIds: string[] = [];

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `carrier-${id}` } });
    return id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    const ids = [...inviteIds, ...groupIds];
    const eventIds = (
      await db.outboxEvent.findMany({ where: { aggregateId: { in: ids } }, select: { id: true } })
    ).map((event) => event.id);
    await db.processedEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.inviteClaim.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.inviteEvent.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.inviteChannel.deleteMany({ where: { inviteId: { in: inviteIds } } });
    await db.invite.deleteMany({ where: { id: { in: inviteIds } } });
    await db.groupApplication.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    store.onModuleDestroy();
    await db.$disconnect();
  });

  it('maps four carriers and scene join to one invite; guards temporary image access', async () => {
    const owner = await user();
    const member = await user();
    const outsider = await user();
    const group = await groups.create(
      owner,
      { name: '载体群组', visibility: GroupVisibility.PRIVATE, joinPolicy: GroupJoinPolicy.DIRECT },
      'req_carrier_group',
      `carrier-${randomUUID()}`,
    );
    groupIds.push(group.id);
    const invite = await invites.create(
      owner,
      { targetType: InviteTargetType.GROUP, targetId: group.id },
      'req_carrier_invite',
    );
    inviteIds.push(invite.id);
    await expect(carriers.card(outsider, invite.id, invite.code)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(carriers.card(owner, invite.id, 'x'.repeat(43))).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    const card = await carriers.card(owner, invite.id, invite.code);
    expect(card.path).toBe(`pages/invite/index?c=${invite.code}&ch=${card.channelId}`);
    const link = await carriers.urlLink(owner, invite.id, invite.code);
    expect(link.urlLink).toBe('https://wxaurl.cn/integration');
    expect((await carriers.urlLink(owner, invite.id, invite.code)).urlLink).toBe(link.urlLink);
    expect(generateUrlLink).toHaveBeenCalledTimes(1);
    const mini = await carriers.miniCode(owner, invite.id, invite.code);
    const poster = await carriers.poster(owner, invite.id, invite.code);
    expect(mini.inviteId).toBe(invite.id);
    expect(poster.inviteId).toBe(invite.id);
    expect(await carriers.asset(owner, mini.assetPath.split('/').at(-1)!)).toEqual(png);
    await expect(carriers.asset(outsider, mini.assetPath.split('/').at(-1)!)).rejects.toMatchObject(
      { code: 'RESOURCE_NOT_FOUND' },
    );
    const scene = generateMiniCode.mock.calls[0][1];
    expect(scene).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await invites.resolveScene(member, scene)).id).toBe(invite.id);
    expect((await invites.joinScene(member, scene, 'req_scene_join')).inviteId).toBe(invite.id);
    expect((await invites.join(member, invite.code, 'req_card_join')).status).toBe('ACTIVE');
    await invites.revoke(owner, invite.id, 'req_carrier_revoke');
    await expect(carriers.asset(owner, mini.assetPath.split('/').at(-1)!)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
    await expect(carriers.urlLink(owner, invite.id, invite.code)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});
