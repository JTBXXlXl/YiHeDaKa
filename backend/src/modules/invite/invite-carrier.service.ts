import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ActivityStatus, GroupStatus } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { INVITE_CARRIER_STORE, type InviteCarrierStore } from './invite-carrier.store';
import { InviteService } from './invite.service';
import { WECHAT_SHARE_GATEWAY, type WechatShareGateway } from './wechat-share.gateway';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '素材不存在', HttpStatus.NOT_FOUND);
const conflict = () => new AppException(ErrorCode.CONFLICT, '邀请不可分享', HttpStatus.CONFLICT);

@Injectable()
export class InviteCarrierService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly db: PrismaService,
    private readonly invites: InviteService,
    @Inject(WECHAT_SHARE_GATEWAY) private readonly wechat: WechatShareGateway,
    @Inject(INVITE_CARRIER_STORE) private readonly store: InviteCarrierStore,
  ) {}

  private page() {
    return this.config.get('INVITE_PAGE_PATH', { infer: true });
  }

  private async context(actorId: string, id: string, code: string) {
    const context = await this.invites.verifyCarrier(actorId, id, code);
    return { ...context, targetId: context.invite.groupId ?? context.invite.activityId! };
  }

  private async channel(id: string, carrierType: string, channelCode = 'default') {
    return this.db.inviteChannel.upsert({
      where: { inviteId_channelCode_carrierType: { inviteId: id, channelCode, carrierType } },
      create: { inviteId: id, channelCode, carrierType },
      update: {},
    });
  }

  async card(actorId: string, id: string, code: string, channelCode?: string) {
    const { invite, title, targetId } = await this.context(actorId, id, code);
    const channel = await this.channel(id, 'CARD', channelCode);
    return {
      inviteId: invite.id,
      channelId: channel.id,
      targetType: invite.targetType,
      targetId,
      title: title.slice(0, 60),
      path: `${this.page()}?c=${code}&ch=${channel.id}`,
      expiresAt: invite.expiresAt,
    };
  }

  async urlLink(actorId: string, id: string, code: string, channelCode?: string) {
    const { invite } = await this.context(actorId, id, code);
    const channel = await this.channel(id, 'URL_LINK', channelCode);
    const cached = await this.store.getLink(channel.id);
    if (cached)
      return { inviteId: id, channelId: channel.id, urlLink: cached, expiresAt: invite.expiresAt };
    const link = await this.wechat.generateUrlLink(
      this.page(),
      `c=${code}&ch=${channel.id}`,
      invite.expiresAt,
    );
    await this.invites.verifyCarrier(actorId, id, code);
    const ttl = Math.max(
      1,
      Math.min(86_400, Math.floor((invite.expiresAt.getTime() - Date.now()) / 1000)),
    );
    await this.store.setLink(channel.id, link, ttl);
    return { inviteId: id, channelId: channel.id, urlLink: link, expiresAt: invite.expiresAt };
  }

  private async image(
    actorId: string,
    id: string,
    code: string,
    carrierType: string,
    channelCode?: string,
  ) {
    const { invite, title, targetId } = await this.context(actorId, id, code);
    const channel = await this.channel(id, carrierType, channelCode);
    const scene = await this.invites.bindScene(id, code, channel.id);
    const png = await this.wechat.generateMiniCode(this.page(), scene);
    await this.invites.verifyCarrier(actorId, id, code);
    const assetId = randomBytes(24).toString('base64url');
    const ttl = Math.max(
      1,
      Math.min(600, Math.floor((invite.expiresAt.getTime() - Date.now()) / 1000)),
    );
    await this.store.putImage(assetId, actorId, id, png, ttl);
    return {
      invite,
      channelId: channel.id,
      title,
      targetId,
      assetId,
      assetExpiresAt: new Date(Date.now() + ttl * 1000),
    };
  }

  async miniCode(actorId: string, id: string, code: string, channelCode?: string) {
    const { invite, channelId, assetId, assetExpiresAt } = await this.image(
      actorId,
      id,
      code,
      'MINI_CODE',
      channelCode,
    );
    return {
      inviteId: id,
      channelId,
      sceneLength: 22,
      assetPath: `/api/v1/invites/assets/${assetId}`,
      assetExpiresAt,
      inviteExpiresAt: invite.expiresAt,
    };
  }

  async poster(actorId: string, id: string, code: string, channelCode?: string) {
    const { invite, channelId, title, targetId, assetId, assetExpiresAt } = await this.image(
      actorId,
      id,
      code,
      'POSTER',
      channelCode,
    );
    return {
      inviteId: id,
      channelId,
      targetType: invite.targetType,
      targetId,
      title: title.slice(0, 60),
      subtitle: '扫码加入学习活动',
      size: { width: 750, height: 1200 },
      qrAssetPath: `/api/v1/invites/assets/${assetId}`,
      assetExpiresAt,
      inviteExpiresAt: invite.expiresAt,
    };
  }

  async asset(actorId: string, assetId: string) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(assetId)) throw hidden();
    const item = await this.store.getImage(assetId);
    if (!item || item.ownerId !== actorId) throw hidden();
    const invite = await this.db.invite.findUnique({ where: { id: item.inviteId } });
    if (
      !invite ||
      invite.inviterId !== actorId ||
      invite.revokedAt ||
      invite.expiresAt <= new Date() ||
      (invite.maxUses !== null && invite.usedCount >= invite.maxUses)
    )
      throw hidden();
    const target = invite.groupId
      ? await this.db.group.findUnique({ where: { id: invite.groupId }, select: { status: true } })
      : await this.db.activity.findUnique({
          where: { id: invite.activityId! },
          select: { status: true },
        });
    if (
      !target ||
      (invite.groupId
        ? target.status !== GroupStatus.ACTIVE
        : target.status !== ActivityStatus.PUBLISHED)
    )
      throw conflict();
    if (item.image.length < 32 || item.image.length > 1_000_000) throw hidden();
    return item.image;
  }
}
