import 'dotenv/config';
import { allowContentSafety } from './content-safety.stub';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { GroupService } from '../src/modules/group/group.service';
import { GroupMemberCategoryService } from '../src/modules/group/group-member-category.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { GroupMemberCapabilityService } from '../src/modules/group/group-member-capability.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';

describe('M14-BE-02 member categories', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null | undefined) => Promise.resolve(value ?? null),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const categories = new GroupMemberCategoryService(
    client,
    audit,
    outbox,
    {
      assertTextAllowed: jest.fn().mockResolvedValue(undefined),
    } as unknown as ContentSafetyService,
    {} as ContentSafetyDraftService,
  );
  const capabilities = new GroupMemberCapabilityService(client, audit, outbox);
  const users: string[] = [];
  const groupIds: string[] = [];

  async function user() {
    const id = randomUUID();
    users.push(id);
    await db.user.create({ data: { id, openid: `category-test-${id}` } });
    return id;
  }

  beforeAll(() => db.$connect());
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM group_member_capability_grants WHERE member_id IN (SELECT id FROM group_members WHERE group_id IN (${groupIds[0]}::uuid, ${groupIds[1]}::uuid))`;
    await db.$executeRaw`DELETE FROM group_member_category_assignments WHERE category_id IN (SELECT id FROM group_member_categories WHERE group_id IN (${groupIds[0]}::uuid, ${groupIds[1]}::uuid))`;
    await db.$executeRaw`DELETE FROM group_member_categories WHERE group_id IN (${groupIds[0]}::uuid, ${groupIds[1]}::uuid)`;
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: groupIds } },
      select: { id: true },
    });
    await db.processedEvent.deleteMany({ where: { eventId: { in: events.map((e) => e.id) } } });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: groupIds } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.groupMember.deleteMany({ where: { groupId: { in: groupIds } } });
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it('isolates groups, assigns active members and removes relations on deletion', async () => {
    const owner = await user();
    const otherOwner = await user();
    const member = await user();
    const first = await groups.create(
      owner,
      { name: '分组一' },
      'req_category_group1',
      'category-group1',
    );
    const second = await groups.create(
      otherOwner,
      { name: '分组二' },
      'req_category_group2',
      'category-group2',
    );
    groupIds.push(first.id, second.id);
    await db.groupMember.create({ data: { groupId: first.id, userId: member } });
    await expect(
      categories.create(member, first.id, '无权分组', 'req_denied'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await capabilities.set(owner, first.id, member, 'MANAGE_CATEGORIES', true, 'req_grant');
    expect((await capabilities.list(member, first.id, member)).capabilities).toEqual([
      'MANAGE_CATEGORIES',
    ]);
    const delegated = await categories.create(member, first.id, '代理分组', 'req_delegated');
    expect(delegated.name).toBe('代理分组');
    await capabilities.set(owner, first.id, member, 'MANAGE_CATEGORIES', false, 'req_revoke');
    await expect(
      categories.create(member, first.id, '撤权后', 'req_denied_again'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const category = await categories.create(owner, first.id, '  阅读组  ', 'req_category_create');
    expect(category.name).toBe('阅读组');
    expect((await categories.create(owner, first.id, '阅读组', 'req_category_retry')).id).toBe(
      category.id,
    );
    await expect(
      categories.assign(otherOwner, second.id, category.id, member, 'req_cross', true),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await categories.assign(owner, first.id, category.id, member, 'req_assign', true);
    await categories.assign(owner, first.id, category.id, member, 'req_assign_retry', true);
    expect(
      (
        await groups.members(owner, first.id, { page: 1, pageSize: 20, categoryId: category.id })
      ).items.map((item) => item.userId),
    ).toEqual([member]);
    await categories.remove(owner, first.id, category.id, 'req_delete');
    await expect(
      groups.members(owner, first.id, { page: 1, pageSize: 20, categoryId: category.id }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
  });
});
