import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '邀请不存在', HttpStatus.NOT_FOUND);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '事件参数无效', HttpStatus.BAD_REQUEST);
type Token = { code?: string; scene?: string; channelId?: string };

@Injectable()
export class InviteAnalyticsService {
  constructor(private readonly db: PrismaService) {}

  private async token(id: string, body: Token) {
    if (Boolean(body.code) === Boolean(body.scene)) throw invalid();
    const codeHash =
      body.code && /^[A-Za-z0-9_-]{43}$/.test(body.code)
        ? createHash('sha256').update(body.code).digest('hex')
        : null;
    const sceneHash =
      body.scene && /^[A-Za-z0-9_-]{22}$/.test(body.scene)
        ? createHash('sha256').update(body.scene).digest('hex')
        : null;
    if (!codeHash && !sceneHash) throw invalid();
    const channel = sceneHash
      ? await this.db.inviteChannel.findUnique({ where: { sceneHash } })
      : null;
    const invite = await this.db.invite.findUnique({ where: { id } });
    if (
      !invite ||
      (codeHash && invite.codeHash !== codeHash) ||
      (sceneHash && invite.sceneHash !== sceneHash && channel?.inviteId !== id)
    )
      throw hidden();
    if (invite.revokedAt || invite.expiresAt <= new Date()) throw hidden();
    if (
      body.channelId &&
      (!/^[0-9a-f-]{36}$/i.test(body.channelId) || (channel && body.channelId !== channel.id))
    )
      throw hidden();
    const channelId = channel?.id ?? body.channelId ?? null;
    if (channelId) {
      const owned = await this.db.inviteChannel.findUnique({ where: { id: channelId } });
      if (!owned || owned.inviteId !== id) throw hidden();
    }
    return { invite, channelId };
  }

  async record(
    id: string,
    body: Token,
    eventType: 'OPEN' | 'LOGIN',
    key: string,
    actorId?: string,
  ) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw invalid();
    const { invite, channelId } = await this.token(id, body);
    if (
      eventType === 'LOGIN' &&
      (!actorId || (invite.targetUserId && invite.targetUserId !== actorId))
    )
      throw hidden();
    const dedupeHash = createHash('sha256')
      .update(`${id}:${channelId ?? ''}:${eventType}:${key}`)
      .digest('hex');
    const event = await this.db.inviteEvent.upsert({
      where: { dedupeHash },
      create: {
        inviteId: id,
        channelId,
        eventType,
        visitorUserId: eventType === 'LOGIN' ? actorId : null,
        dedupeHash,
      },
      update: {},
    });
    if (
      event.inviteId !== id ||
      event.channelId !== channelId ||
      event.eventType !== eventType ||
      (eventType === 'LOGIN' && event.visitorUserId !== actorId)
    )
      throw invalid();
    return { accepted: true, eventId: event.id };
  }

  async statistics(actorId: string, id: string) {
    const invite = await this.db.invite.findUnique({ where: { id } });
    if (!invite || invite.inviterId !== actorId) throw hidden();
    const channels = await this.db.inviteChannel.findMany({
      where: { inviteId: id },
      orderBy: { createdAt: 'asc' },
    });
    const groups = await this.db.inviteEvent.groupBy({
      by: ['channelId', 'eventType'],
      where: { inviteId: id },
      _count: { _all: true },
    });
    const counts = (channelId: string | null) => {
      const count = (type: string) =>
        groups.find((g) => g.channelId === channelId && g.eventType === type)?._count._all ?? 0;
      const opens = count('OPEN');
      const joins = count('JOIN_SUCCESS');
      return {
        opens,
        logins: count('LOGIN'),
        joinRequests: count('JOIN_REQUEST'),
        joins,
        rejected: count('REJECTED'),
        conversionRate: opens ? Number((joins / opens).toFixed(4)) : null,
      };
    };
    return {
      inviteId: id,
      attribution: 'event-time channel; anonymous OPEN is unlinked',
      unattributed: counts(null),
      channels: channels.map((c) => ({
        id: c.id,
        channelCode: c.channelCode,
        carrierType: c.carrierType,
        ...counts(c.id),
      })),
    };
  }
}
