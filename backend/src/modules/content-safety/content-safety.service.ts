import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { ContentSafetyDraftService } from './content-safety-draft.service';
import { randomUUID } from 'node:crypto';

type Json = Record<string, unknown>;

/** 微信 2.0 文本检测。只接受服务端用户 ID，不相信客户端传来的 openid。 */
@Injectable()
export class ContentSafetyService {
  private token: string | null = null;
  private expiresAt = 0;
  private pendingToken: Promise<string> | null = null;

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly db: PrismaService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  async requestMediaReview(userId: string, mediaType: 1 | 2, mediaUrl: string): Promise<string> {
    if (this.config.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true }) !== 'live')
      throw this.unavailable();
    const user = await this.db.user.findUnique({ where: { id: userId }, select: { openid: true } });
    if (!user || user.openid.startsWith('local_')) throw this.unavailable();
    const response = await this.post('/wxa/media_check_async', {
      version: 2,
      openid: user.openid,
      scene: 3,
      media_type: mediaType,
      media_url: mediaUrl,
    });
    if (
      typeof response.trace_id !== 'string' ||
      !response.trace_id ||
      response.trace_id.length > 128
    )
      throw this.unavailable();
    return response.trace_id;
  }

  async assertTextAllowed(
    userId: string,
    scene: 1 | 2 | 3 | 4,
    content: string,
    draft?: {
      kind:
        | 'PROFILE_EDIT'
        | 'GROUP_EDIT'
        | 'PLAN_EDIT'
        | 'TEMPLATE_EDIT'
        | 'ACTIVITY_EDIT'
        | 'INTERACTION'
        | 'CATEGORY_EDIT'
        | 'SIGNIN_EDIT'
        | 'MAKEUP_ACTION'
        | 'UPLOAD_INTENT'
        | 'REPORT_ACTION'
        | 'HELP_EDIT'
        | 'GROUP_MANAGEMENT'
        | 'CHECKIN_ACTION'
        | 'CHECKIN_SUBMISSION';
      targetId?: string;
      requestKey?: string;
      snapshot: unknown;
      noticeKind?: 'CONTENT_SUBMISSION_NEEDS_EDIT' | 'CONTENT_ACTION_NEEDS_EDIT';
    },
  ): Promise<void> {
    try {
      await this.checkText(userId, scene, content);
    } catch (error) {
      if (
        !draft ||
        !(error instanceof AppException) ||
        ![
          ErrorCode.CONTENT_REJECTED,
          ErrorCode.CONTENT_REVIEW_REQUIRED,
          ErrorCode.CONTENT_CHECK_UNAVAILABLE,
        ].includes(error.code as typeof ErrorCode.CONTENT_REJECTED)
      )
        throw error;
      let draftId: string | null = null;
      try {
        draftId =
          (await this.drafts.saveFailure({
            userId,
            kind: draft.kind,
            targetId: draft.targetId,
            requestKey: draft.requestKey ?? randomUUID(),
            decision:
              error.code === ErrorCode.CONTENT_REJECTED
                ? 'RISKY'
                : error.code === ErrorCode.CONTENT_REVIEW_REQUIRED
                  ? 'REVIEW'
                  : 'UNAVAILABLE',
            snapshot: draft.snapshot,
            noticeKind:
              draft.noticeKind ??
              (draft.kind === 'INTERACTION'
                ? 'CONTENT_INTERACTION_NEEDS_EDIT'
                : draft.kind === 'UPLOAD_INTENT'
                  ? 'CONTENT_UPLOAD_NEEDS_EDIT'
                  : draft.kind === 'SIGNIN_EDIT' || draft.kind === 'MAKEUP_ACTION'
                    ? 'CONTENT_SUBMISSION_NEEDS_EDIT'
                    : (draft.kind === 'GROUP_EDIT' && !draft.targetId) ||
                        draft.kind === 'PLAN_EDIT' ||
                        draft.kind === 'TEMPLATE_EDIT' ||
                        draft.kind === 'ACTIVITY_EDIT'
                      ? 'CONTENT_DRAFT_NEEDS_EDIT'
                      : 'CONTENT_EDIT_NEEDS_EDIT'),
          })) ?? null;
      } catch {
        /* Original unsafe write remains rejected. */
      }
      const response = error.getResponse() as { message?: string };
      throw new AppException(error.code, response.message ?? '内容审核失败', error.getStatus(), {
        draftId,
        draftSaved: Boolean(draftId),
      });
    }
  }

  private async checkText(userId: string, scene: 1 | 2 | 3 | 4, content: string): Promise<void> {
    if (!content.trim()) return;
    const mode = this.config.get('WECHAT_CONTENT_SAFETY_MODE', { infer: true });
    if (this.config.get('NODE_ENV', { infer: true }) === 'production' && mode !== 'live')
      throw this.unavailable();
    if (mode === 'off' || mode === 'sandbox') return;
    const user = await this.db.user.findUnique({ where: { id: userId }, select: { openid: true } });
    if (!user || user.openid.startsWith('local_')) throw this.unavailable();
    const payload = await this.post('/wxa/msg_sec_check', {
      version: 2,
      openid: user.openid,
      scene,
      content,
    });
    const result = payload.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw this.unavailable();
    const suggest = (result as Json).suggest;
    if (suggest === 'pass') return;
    if (suggest === 'risky')
      throw new AppException(
        ErrorCode.CONTENT_REJECTED,
        '内容未通过安全审核，请修改后重试',
        HttpStatus.BAD_REQUEST,
      );
    if (suggest === 'review')
      throw new AppException(
        ErrorCode.CONTENT_REVIEW_REQUIRED,
        '内容暂不能发布，请修改后重试',
        HttpStatus.CONFLICT,
      );
    throw this.unavailable();
  }

  private unavailable(): AppException {
    return new AppException(
      ErrorCode.CONTENT_CHECK_UNAVAILABLE,
      '内容安全审核暂不可用，请稍后重试',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private async json(response: Response): Promise<Json> {
    if (!response.ok) throw this.unavailable();
    const raw = await response.text();
    if (raw.length > 16_384) throw this.unavailable();
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw this.unavailable();
      return value as Json;
    } catch {
      throw this.unavailable();
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.expiresAt > Date.now()) return this.token;
    if (!this.pendingToken)
      this.pendingToken = this.fetchToken().finally(() => {
        this.pendingToken = null;
      });
    return this.pendingToken;
  }

  private async fetchToken(): Promise<string> {
    const appid = this.config.get('WECHAT_APP_ID', { infer: true });
    const secret = this.config.get('WECHAT_APP_SECRET', { infer: true });
    if (!appid || !secret) throw this.unavailable();
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', appid);
    url.searchParams.set('secret', secret);
    try {
      const data = await this.json(await fetch(url, { signal: AbortSignal.timeout(5000) }));
      if (
        typeof data.access_token !== 'string' ||
        !data.access_token ||
        typeof data.expires_in !== 'number' ||
        !Number.isFinite(data.expires_in) ||
        data.expires_in <= 0
      )
        throw this.unavailable();
      this.token = data.access_token;
      this.expiresAt = Date.now() + Math.max(0, data.expires_in - 120) * 1000;
      return this.token;
    } catch {
      throw this.unavailable();
    }
  }

  private async post(path: string, body: Json, retry = true): Promise<Json> {
    const url = new URL(`https://api.weixin.qq.com${path}`);
    url.searchParams.set('access_token', await this.accessToken());
    let data: Json;
    try {
      data = await this.json(
        await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        }),
      );
    } catch {
      throw this.unavailable();
    }
    if ((data.errcode === 40001 || data.errcode === 42001) && retry) {
      this.token = null;
      this.expiresAt = 0;
      return this.post(path, body, false);
    }
    if (data.errcode !== 0) throw this.unavailable();
    return data;
  }
}
