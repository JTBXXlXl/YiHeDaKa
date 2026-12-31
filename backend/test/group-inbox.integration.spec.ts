import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { EventHandlerRegistry } from '../src/infrastructure/outbox/event-handler.registry';
import { InboxService } from '../src/modules/notification/inbox.service';
import type { PrismaService } from '../src/database/prisma.service';

(process.env.TEST_GROUP_INBOX === '1' ? it : it.skip)(
  'delivers group inbox messages only to eligible recipients and handles replay',
  async () => {
    const db = new PrismaClient();
    const registry = new EventHandlerRegistry();
    const rollback = new Error('rollback fixture');
    try {
      await expect(
        db.$transaction(async (tx) => {
          const inbox = new InboxService(tx as unknown as PrismaService);
          const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
          const [ownerId, member, disabled, late] = ids;
          await tx.user.createMany({ data: ids.map((id) => ({ id, openid: id })) });
          const group = await tx.group.create({ data: { name: 'Readers', ownerId } });
          const now = new Date();
          await tx.groupMember.createMany({
            data: ids.map((userId) => ({
              groupId: group.id,
              userId,
              role: userId === ownerId ? ('OWNER' as const) : ('MEMBER' as const),
              status: userId === disabled ? ('DISABLED' as const) : ('ACTIVE' as const),
              joinedAt: new Date(+now + (userId === late ? 10000 : -10000)),
            })),
          });
          const activity = await tx.activity.create({
            data: {
              ownerId,
              groupId: group.id,
              type: 'SIGNIN',
              title: 'Book club',
              status: 'PUBLISHED',
              startAt: now,
              publishedAt: now,
            },
          });
          const dispatch = (
            eventType: string,
            aggregateId: string,
            eventId = randomUUID(),
            reason = '',
          ) =>
            registry.dispatch(
              {
                eventType,
                aggregateId,
                eventId,
                aggregateType: aggregateId === activity.id ? 'Activity' : 'Group',
                version: 1,
                requestId: randomUUID(),
                occurredAt: now.toISOString(),
                payload: { actorId: ownerId, targetUserId: member, reason },
              },
              tx,
            );
          await dispatch('Activity.Published', activity.id, randomUUID(), 'REOPENED');
          expect(await tx.inboxMessage.count({ where: { targetId: activity.id } })).toBe(0);
          await dispatch('Activity.Published', activity.id);
          await dispatch('Activity.Published', activity.id);
          expect(await tx.inboxMessage.count({ where: { targetId: activity.id } })).toBe(1);
          expect((await inbox.list(member, 1, 10)).items[0]).toMatchObject({
            activityTitle: 'Book club',
            groupName: 'Readers',
            canOpen: true,
            targetId: activity.id,
          });
          for (const type of [
            'Group.AdminGranted',
            'Group.AdminRevoked',
            'Group.OwnerTransferred',
          ]) {
            const id = randomUUID();
            await dispatch(type, group.id, id);
            await dispatch(type, group.id, id);
          }
          expect((await inbox.list(member, 1, 10)).unreadCount).toBe(4);
          expect((await inbox.list(ownerId, 1, 10)).items[0].kind).toBe('GROUP_OWNER_SENT');
          await tx.groupMember.updateMany({ where: { userId: member }, data: { status: 'LEFT' } });
          expect(
            (await inbox.list(member, 1, 10)).items.find((m) => m.kind === 'GROUP_ACTIVITY'),
          ).toMatchObject({ activityTitle: null, canOpen: false, targetId: null });
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$disconnect();
    }
  },
  30000,
);
