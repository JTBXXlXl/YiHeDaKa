import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityStatus,
  ActivityType,
  GroupMemberStatus,
  GroupStatus,
  Prisma,
} from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import type { CreateSigninSessionDto } from './signin.dto';
import type { SigninTokenClaims } from './signin-token.service';

const bad = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);
const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '签到场次不存在', HttpStatus.NOT_FOUND);
const conflict = () => new AppException(ErrorCode.CONFLICT, '签到条件不满足', HttpStatus.CONFLICT);
const validKey = (key: string) => /^[A-Za-z0-9_-]{8,80}$/.test(key);
const dateAt = (now: Date, timezone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

@Injectable()
export class SigninService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly safety: ContentSafetyService,
  ) {}

  private async assertCanCreateSession(
    activityId: string,
    userId: string,
    startsAt: Date,
    endsAt: Date,
  ) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR SHARE`;
      const activity = await tx.activity.findUnique({
        where: { id: activityId },
        include: {
          members: { where: { userId } },
          group: { include: { members: { where: { userId } } } },
        },
      });
      if (
        !activity ||
        activity.ownerId !== userId ||
        activity.type !== ActivityType.SIGNIN ||
        activity.status !== ActivityStatus.PUBLISHED ||
        (!activity.group && activity.members[0]?.status !== 'ACTIVE') ||
        (activity.group &&
          (activity.group.status !== GroupStatus.ACTIVE ||
            activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
      )
        throw hidden();
      if (startsAt < activity.startAt || (activity.endAt && endsAt > activity.endAt))
        throw conflict();
    });
  }

  async createSession(
    activityId: string,
    userId: string,
    body: CreateSigninSessionDto,
    key: string,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    if (!validKey(key)) throw bad('Idempotency-Key 无效');
    const title = body.title.trim();
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (
      !title ||
      !Number.isFinite(startsAt.getTime()) ||
      !Number.isFinite(endsAt.getTime()) ||
      endsAt <= startsAt ||
      endsAt.getTime() <= Date.now()
    )
      throw bad('场次时间或标题无效');
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          activityId,
          title,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
        }),
      )
      .digest('hex');
    const existing = await this.db.checkinSession.findUnique({
      where: { createdBy_creationKey: { createdBy: userId, creationKey: key } },
    });
    if (existing) {
      if (retryDraft) throw conflict();
      if (existing.creationHash !== hash) throw conflict();
      return this.sessionResult(existing);
    }
    await this.assertCanCreateSession(activityId, userId, startsAt, endsAt);
    try {
      await this.safety.assertTextAllowed(
        userId,
        3,
        title,
        retryDraft
          ? undefined
          : {
              kind: 'SIGNIN_EDIT',
              targetId: activityId,
              requestKey: key,
              snapshot: { title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
            },
      );
    } catch (error) {
      if (!retryDraft || !(error instanceof AppException)) throw error;
      const response = error.getResponse() as { message?: string };
      const available = retryDraft.expiresAt > new Date();
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId: available ? retryDraft.id : null,
        draftSaved: available,
      });
    }
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR SHARE`;
        const activity = await tx.activity.findUnique({
          where: { id: activityId },
          include: {
            members: { where: { userId } },
            group: { include: { members: { where: { userId } } } },
          },
        });
        if (
          !activity ||
          activity.ownerId !== userId ||
          activity.type !== ActivityType.SIGNIN ||
          activity.status !== ActivityStatus.PUBLISHED ||
          (!activity.group && activity.members[0]?.status !== 'ACTIVE') ||
          (activity.group &&
            (activity.group.status !== GroupStatus.ACTIVE ||
              activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
        )
          throw hidden();
        if (startsAt < activity.startAt || (activity.endAt && endsAt > activity.endAt))
          throw conflict();
        const again = await tx.checkinSession.findUnique({
          where: { createdBy_creationKey: { createdBy: userId, creationKey: key } },
        });
        if (again) {
          if (retryDraft) throw conflict();
          if (again.creationHash !== hash) throw conflict();
          return this.sessionResult(again);
        }
        if (retryDraft) {
          const consumed = await tx.$executeRaw`
            DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
              AND user_id=${userId}::uuid AND kind='SIGNIN_EDIT' AND target_id=${activityId}::uuid
              AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
          if (consumed !== 1) throw conflict();
        }
        const session = await tx.checkinSession.create({
          data: {
            activityId,
            title,
            startsAt,
            endsAt,
            createdBy: userId,
            creationKey: key,
            creationHash: hash,
          },
        });
        await this.audit.write(
          {
            actorId: userId,
            action: 'SIGNIN_SESSION_CREATED',
            targetType: 'CheckinSession',
            targetId: session.id,
            requestId,
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'CheckinSession',
            aggregateId: session.id,
            eventType: 'Signin.SessionCreated',
            version: 1,
            requestId,
            payload: { sessionId: session.id, activityId, actorId: userId },
          },
          tx,
        );
        return this.sessionResult(session);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.db.checkinSession.findUnique({
          where: { createdBy_creationKey: { createdBy: userId, creationKey: key } },
        });
        if (duplicate) {
          if (duplicate.creationHash !== hash) throw conflict();
          return this.sessionResult(duplicate);
        }
      }
      throw error;
    }
  }

  async sign(sessionId: string, userId: string, key: string, requestId: string) {
    return this.complete(sessionId, userId, key, requestId);
  }

  async scan(
    sessionId: string,
    userId: string,
    key: string,
    requestId: string,
    claims: SigninTokenClaims,
  ) {
    return this.complete(sessionId, userId, key, requestId, claims);
  }

  private async complete(
    sessionId: string,
    userId: string,
    key: string,
    requestId: string,
    claims?: SigninTokenClaims,
  ) {
    if (!validKey(key)) throw bad('Idempotency-Key 无效');
    const existing = await this.db.signinRecord.findUnique({
      where: { sessionId_userId: { sessionId, userId } },
    });
    if (existing) {
      if (claims)
        throw new AppException(ErrorCode.SIGNIN_TOKEN_CONSUMED, '已签到', HttpStatus.CONFLICT);
      return this.recordResult(existing);
    }
    try {
      return await this.db.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM checkin_sessions WHERE id = ${sessionId}::uuid FOR SHARE`;
        if (!locked[0]) throw hidden();
        const session = await tx.checkinSession.findUniqueOrThrow({
          where: { id: sessionId },
          include: {
            activity: {
              include: {
                members: { where: { userId } },
                group: { include: { members: { where: { userId } } } },
              },
            },
          },
        });
        const again = await tx.signinRecord.findUnique({
          where: { sessionId_userId: { sessionId, userId } },
        });
        if (again) {
          if (claims)
            throw new AppException(ErrorCode.SIGNIN_TOKEN_CONSUMED, '已签到', HttpStatus.CONFLICT);
          return this.recordResult(again);
        }
        const activity = session.activity;
        if (claims && (claims.sid !== sessionId || claims.aid !== activity.id))
          throw new AppException(
            ErrorCode.SIGNIN_TOKEN_INVALID,
            '签到码无效',
            HttpStatus.BAD_REQUEST,
          );
        if (
          activity.type !== ActivityType.SIGNIN ||
          activity.status !== ActivityStatus.PUBLISHED ||
          (!activity.group && activity.members[0]?.status !== 'ACTIVE') ||
          (activity.group &&
            (activity.group.status !== GroupStatus.ACTIVE ||
              activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
        )
          throw hidden();
        if (activity.group && !activity.openToMembers && activity.members[0]?.status !== 'ACTIVE')
          throw new AppException(
            ErrorCode.ACTIVITY_MEMBERSHIP_REQUIRED,
            '请先通过邀请加入本任务',
            HttpStatus.FORBIDDEN,
          );
        const now = new Date();
        if (
          claims &&
          (Math.floor(now.getTime() / 1000) < claims.iat ||
            Math.floor(now.getTime() / 1000) >= claims.exp)
        )
          throw new AppException(
            ErrorCode.SIGNIN_TOKEN_EXPIRED,
            '签到码已过期',
            HttpStatus.CONFLICT,
          );
        if (
          session.status !== 'OPEN' ||
          now < session.startsAt ||
          now > session.endsAt ||
          now < activity.startAt ||
          (activity.endAt && now > activity.endAt)
        )
          throw conflict();
        const targetDate = dateAt(now, activity.timezone);
        if (activity.group && activity.members[0]?.status !== 'ACTIVE')
          await tx.activityMember.upsert({
            where: { activityId_userId: { activityId: activity.id, userId } },
            create: { activityId: activity.id, userId, status: 'ACTIVE', joinedAt: now },
            update: { status: 'ACTIVE', joinedAt: now },
          });
        const record = await tx.signinRecord.create({
          data: {
            sessionId,
            activityId: activity.id,
            userId,
            targetDate: new Date(`${targetDate}T00:00:00.000Z`),
            signedAt: now,
            source: claims ? 'QR' : 'ONE_TAP',
            tokenJti: claims?.jti,
            tokenRound: claims?.round,
          },
        });
        await this.audit.write(
          {
            actorId: userId,
            action: 'SIGNIN_COMPLETED',
            targetType: 'SigninRecord',
            targetId: record.id,
            requestId,
          },
          tx,
        );
        await this.outbox.enqueue(
          {
            aggregateType: 'SigninRecord',
            aggregateId: record.id,
            eventType: 'Signin.Completed',
            version: 1,
            requestId,
            payload: {
              recordId: record.id,
              sessionId,
              activityId: activity.id,
              userId,
              targetDate,
              source: claims ? 'QR' : 'ONE_TAP',
            },
          },
          tx,
        );
        return this.recordResult(record);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const duplicate = await this.db.signinRecord.findUnique({
          where: { sessionId_userId: { sessionId, userId } },
        });
        if (duplicate) {
          if (claims)
            throw new AppException(ErrorCode.SIGNIN_TOKEN_CONSUMED, '已签到', HttpStatus.CONFLICT);
          return this.recordResult(duplicate);
        }
      }
      throw error;
    }
  }

  private sessionResult(row: {
    id: string;
    activityId: string;
    title: string;
    startsAt: Date;
    endsAt: Date;
    status: string;
  }) {
    return {
      id: row.id,
      activityId: row.activityId,
      title: row.title,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      status: row.status,
    };
  }
  private recordResult(row: {
    id: string;
    sessionId: string;
    activityId: string;
    targetDate: Date;
    signedAt: Date;
    source: string;
  }) {
    return {
      id: row.id,
      sessionId: row.sessionId,
      activityId: row.activityId,
      targetDate: row.targetDate.toISOString().slice(0, 10),
      signedAt: row.signedAt,
      source: row.source,
    };
  }
}
