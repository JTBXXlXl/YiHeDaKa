import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ActivityStatus, ActivityType, GroupMemberStatus, GroupStatus } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import {
  WECHAT_SHARE_GATEWAY,
  type WechatShareGateway,
} from '../invite/wechat-share.gateway';
import { SigninScanRateService } from './signin-scan-rate.service';
import { SigninSceneStore } from './signin-scene.store';
import { SigninService } from './signin.service';
import { SigninTokenService } from './signin-token.service';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '签到场次不存在', HttpStatus.NOT_FOUND);
const conflict = () => new AppException(ErrorCode.CONFLICT, '签到场次不可用', HttpStatus.CONFLICT);
const invalidToken = () =>
  new AppException(ErrorCode.SIGNIN_TOKEN_INVALID, '签到码无效', HttpStatus.BAD_REQUEST);

/** Canvas / in-app scan payload prefix; WeChat system camera still shows text for canvas codes. */
export const SIGNIN_QR_PAYLOAD_PREFIX = 'easyhe.signin.v1:';

@Injectable()
export class SigninQrService {
  constructor(
    private readonly db: PrismaService,
    private readonly signin: SigninService,
    private readonly tokens: SigninTokenService,
    private readonly rate: SigninScanRateService,
    private readonly scenes: SigninSceneStore,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Inject(WECHAT_SHARE_GATEWAY) private readonly wechat: WechatShareGateway,
  ) {}

  private async ownedSession(sessionId: string, userId: string) {
    const session = await this.db.checkinSession.findUnique({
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
    const activity = session?.activity;
    if (
      !session ||
      !activity ||
      activity.ownerId !== userId ||
      activity.type !== ActivityType.SIGNIN ||
      activity.members[0]?.status !== 'ACTIVE' ||
      (activity.group &&
        (activity.group.status !== GroupStatus.ACTIVE ||
          activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
    )
      throw hidden();
    return session;
  }

  private sceneForToken(token: string) {
    return createHash('sha256')
      .update(`signin:scene:v1:${token}`)
      .digest('base64url')
      .slice(0, 22);
  }

  private page() {
    return this.config.get('SIGNIN_PAGE_PATH', { infer: true });
  }

  async issue(sessionId: string, userId: string) {
    const session = await this.ownedSession(sessionId, userId);
    const now = new Date();
    if (
      session.status !== 'OPEN' ||
      session.activity.status !== ActivityStatus.PUBLISHED ||
      now < session.startsAt ||
      now >= session.endsAt ||
      now < session.activity.startAt ||
      (session.activity.endAt && now > session.activity.endAt)
    )
      throw conflict();
    const issued = this.tokens.issue(
      session.id,
      session.activityId,
      session.endsAt,
      now,
      session.rotationSeconds,
      session.tokenTtlSeconds,
    );
    const scene = this.sceneForToken(issued.token);
    const ttlSeconds = Math.max(
      1,
      Math.min(120, Math.ceil((issued.expiresAt.getTime() - now.getTime()) / 1000) + 5),
    );
    await this.scenes.bindToken(scene, issued.token, ttlSeconds);
    const qrContent = `${SIGNIN_QR_PAYLOAD_PREFIX}${issued.token}`;
    let miniCodeAssetPath: string | undefined;
    let miniCodeAssetExpiresAt: Date | undefined;
    try {
      const image = await this.wechat.generateMiniCode(this.page(), scene);
      const assetId = randomBytes(24).toString('base64url');
      await this.scenes.putImage(assetId, userId, image, ttlSeconds);
      miniCodeAssetPath = `/api/v1/checkin-sessions/qr-assets/${assetId}`;
      miniCodeAssetExpiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    } catch (error) {
      // Soft-fail: host can still show canvas payload for in-app wx.scanCode.
      if (
        !(error instanceof AppException) ||
        (error.code !== ErrorCode.WECHAT_SHARE_UNAVAILABLE &&
          error.code !== ErrorCode.WECHAT_SHARE_REJECTED)
      )
        throw error;
    }
    return {
      token: issued.token,
      expiresAt: issued.expiresAt,
      rotationSeconds: issued.rotationSeconds,
      scene,
      qrContent,
      miniCodeAssetPath,
      miniCodeAssetExpiresAt,
    };
  }

  async resolveScene(scene: string) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(scene)) throw invalidToken();
    const token = await this.scenes.getToken(scene);
    if (!token) throw invalidToken();
    return token;
  }

  async asset(actorId: string, assetId: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(assetId)) throw hidden();
    const row = await this.scenes.getImage(assetId);
    if (!row || row.ownerId !== actorId) throw hidden();
    return row.image;
  }

  async scan(
    token: string,
    userId: string,
    key: string,
    requestId: string,
    ip: string,
    deviceId: string | undefined,
  ) {
    await this.rate.assertAllowed(userId, ip, deviceId);
    const claims = this.tokens.verify(token);
    return this.signin.scan(claims.sid, userId, key, requestId, claims);
  }

  async close(sessionId: string, userId: string, requestId: string) {
    await this.ownedSession(sessionId, userId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM checkin_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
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
      const activity = session.activity;
      if (
        activity.ownerId !== userId ||
        activity.type !== ActivityType.SIGNIN ||
        activity.members[0]?.status !== 'ACTIVE' ||
        (activity.group &&
          (activity.group.status !== GroupStatus.ACTIVE ||
            activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
      )
        throw hidden();
      if (session.status === 'CLOSED')
        return { id: session.id, status: session.status, closedAt: session.closedAt };
      const closedAt = new Date();
      await tx.checkinSession.update({
        where: { id: sessionId },
        data: { status: 'CLOSED', closedAt },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'SIGNIN_SESSION_CLOSED',
          targetType: 'CheckinSession',
          targetId: sessionId,
          requestId,
        },
        tx,
      );
      await this.outbox.enqueue(
        {
          aggregateType: 'CheckinSession',
          aggregateId: sessionId,
          eventType: 'Signin.SessionClosed',
          version: 1,
          requestId,
          payload: { sessionId, activityId: activity.id, actorId: userId },
        },
        tx,
      );
      return { id: session.id, status: 'CLOSED', closedAt };
    });
  }
}
