import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { resolvePhoneEncryptionKeys } from '../../common/crypto/phone-crypto';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';

export type SafetyDraftKind =
  | 'PROFILE_EDIT'
  | 'GROUP_EDIT'
  | 'GROUP_MANAGEMENT'
  | 'CATEGORY_EDIT'
  | 'ACTIVITY_EDIT'
  | 'PLAN_EDIT'
  | 'TEMPLATE_EDIT'
  | 'CHECKIN_SUBMISSION'
  | 'CHECKIN_ACTION'
  | 'INTERACTION'
  | 'MAKEUP_ACTION'
  | 'SIGNIN_EDIT'
  | 'REPORT_ACTION'
  | 'HELP_EDIT'
  | 'UPLOAD_INTENT';
export type SafetyDraftDecision = 'RISKY' | 'REVIEW' | 'UNAVAILABLE';

type DraftRow = {
  id: string;
  kind: SafetyDraftKind;
  targetId: string | null;
  requestKey: string;
  decision: SafetyDraftDecision;
  ciphertext: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
};

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '修改稿不存在', HttpStatus.NOT_FOUND);
const unavailable = () =>
  new AppException(
    ErrorCode.CONTENT_CHECK_UNAVAILABLE,
    '修改稿暂不可用',
    HttpStatus.SERVICE_UNAVAILABLE,
  );
const conflict = () =>
  new AppException(ErrorCode.CONFLICT, '重复请求的内容不一致', HttpStatus.CONFLICT);

@Injectable()
export class ContentSafetyDraftService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  private keys(): Buffer[] {
    const base = resolvePhoneEncryptionKeys(
      this.config.get('CONTENT_SAFETY_DRAFT_KEY', { infer: true }),
      this.config.get('CONTENT_SAFETY_DRAFT_KEY_PREVIOUS', { infer: true }),
    );
    if (!base.length) throw unavailable();
    return base.map((key) =>
      Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), 'easyhe-content-safety-draft-v1', 32)),
    );
  }

  private encrypt(id: string, userId: string, plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys()[0], iv);
    cipher.setAAD(Buffer.from(`${id}:${userId}`));
    const value = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return [
      'v1',
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      value.toString('base64url'),
    ].join('.');
  }

  private decrypt(id: string, userId: string, payload: string): unknown {
    const parts = payload.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') throw unavailable();
    for (const key of this.keys()) {
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'));
        decipher.setAAD(Buffer.from(`${id}:${userId}`));
        decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
        const raw = Buffer.concat([
          decipher.update(Buffer.from(parts[3], 'base64url')),
          decipher.final(),
        ]);
        return JSON.parse(raw.toString('utf8')) as unknown;
      } catch {
        /* A previous rotation key may decrypt this draft. */
      }
    }
    throw unavailable();
  }

  async saveFailure(input: {
    userId: string;
    kind: SafetyDraftKind;
    targetId?: string;
    requestKey: string;
    decision: SafetyDraftDecision;
    snapshot: unknown;
    noticeKind:
      | 'CONTENT_DRAFT_NEEDS_EDIT'
      | 'CONTENT_EDIT_NEEDS_EDIT'
      | 'CONTENT_SUBMISSION_NEEDS_EDIT'
      | 'CONTENT_ACTION_NEEDS_EDIT'
      | 'CONTENT_INTERACTION_NEEDS_EDIT'
      | 'CONTENT_UPLOAD_NEEDS_EDIT';
  }): Promise<string> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(input.requestKey)) throw conflict();
    const plain = JSON.stringify(input.snapshot);
    if (!plain || Buffer.byteLength(plain) > 8192) throw conflict();
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          targetId: input.targetId ?? null,
          decision: input.decision,
          snapshot: input.snapshot,
        }),
      )
      .digest('hex');
    const id = randomUUID();
    const ciphertext = this.encrypt(id, input.userId, plain);
    return this.db.$transaction(async (tx) => {
      const inserted = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO content_safety_drafts
          (id,user_id,kind,target_id,request_key,request_hash,decision,ciphertext,expires_at)
        VALUES (${id}::uuid,${input.userId}::uuid,${input.kind},${input.targetId ?? null}::uuid,
          ${input.requestKey},${hash},${input.decision},${ciphertext},CURRENT_TIMESTAMP + INTERVAL '7 days')
        ON CONFLICT (user_id,kind,request_key) DO NOTHING RETURNING id`;
      if (!inserted[0]) {
        const existing = await tx.$queryRaw<Array<{ id: string; requestHash: string }>>`
          SELECT id,request_hash AS "requestHash" FROM content_safety_drafts
          WHERE user_id=${input.userId}::uuid AND kind=${input.kind} AND request_key=${input.requestKey}
            AND expires_at>CURRENT_TIMESTAMP`;
        if (!existing[0] || existing[0].requestHash !== hash) throw conflict();
        return existing[0].id;
      }
      await tx.$executeRaw`
        INSERT INTO inbox_messages (id,user_id,kind,dedupe_key,target_id)
        VALUES (gen_random_uuid(),${input.userId}::uuid,${input.noticeKind},${`CONTENT_DRAFT:${id}`},${id}::uuid)
        ON CONFLICT (dedupe_key) DO NOTHING`;
      return id;
    });
  }

  async list(userId: string, page = 1, pageSize = 20) {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw conflict();
    return this.db.$queryRaw<Array<Omit<DraftRow, 'ciphertext' | 'targetId'>>>`
      SELECT id,kind,decision,created_at AS "createdAt",expires_at AS "expiresAt"
      FROM content_safety_drafts WHERE user_id=${userId}::uuid AND expires_at>CURRENT_TIMESTAMP
      ORDER BY created_at DESC,id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  }

  async detail(userId: string, id: string) {
    const rows = await this.db.$queryRaw<DraftRow[]>`
      SELECT id,kind,target_id AS "targetId",request_key AS "requestKey",decision,ciphertext,
        created_at AS "createdAt",updated_at AS "updatedAt",expires_at AS "expiresAt"
      FROM content_safety_drafts WHERE id=${id}::uuid AND user_id=${userId}::uuid
        AND expires_at>CURRENT_TIMESTAMP LIMIT 1`;
    const row = rows[0];
    if (!row) throw hidden();
    const { ciphertext, ...visible } = row;
    return { ...visible, snapshot: this.decrypt(id, userId, ciphertext) };
  }

  async replaceProfile(
    userId: string,
    id: string,
    snapshot: {
      nickname?: string;
      bio?: string | null;
      avatarUrl?: string | null;
    },
  ): Promise<void> {
    if (!Object.keys(snapshot).length)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '修改稿不能为空', HttpStatus.BAD_REQUEST);
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='PROFILE_EDIT'
        AND target_id=${userId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceGroup(
    userId: string,
    id: string,
    targetId: string,
    snapshot: object,
  ): Promise<void> {
    if (!Object.keys(snapshot).length)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '修改稿不能为空', HttpStatus.BAD_REQUEST);
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='GROUP_EDIT'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceGroupCreate(userId: string, id: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='GROUP_EDIT'
        AND target_id IS NULL AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replacePlanCreate(userId: string, id: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='PLAN_EDIT'
        AND target_id IS NULL AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replacePlanEdit(
    userId: string,
    id: string,
    targetId: string,
    snapshot: object,
  ): Promise<void> {
    if (!Object.keys(snapshot).length)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '修改稿不能为空', HttpStatus.BAD_REQUEST);
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='PLAN_EDIT'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceTemplateEdit(
    userId: string,
    id: string,
    targetId: string,
    snapshot: object,
  ): Promise<void> {
    if (!Object.keys(snapshot).length)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '修改稿不能为空', HttpStatus.BAD_REQUEST);
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='TEMPLATE_EDIT'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceTemplateCreate(userId: string, id: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='TEMPLATE_EDIT'
        AND target_id IS NULL AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceActivityEdit(
    userId: string,
    id: string,
    targetId: string,
    snapshot: object,
  ): Promise<void> {
    if (!Object.keys(snapshot).length)
      throw new AppException(ErrorCode.VALIDATION_FAILED, '修改稿不能为空', HttpStatus.BAD_REQUEST);
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='ACTIVITY_EDIT'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async listInteraction(userId: string, targetId: string) {
    const rows = await this.db.$queryRaw<DraftRow[]>`
      SELECT id,kind,target_id AS "targetId",request_key AS "requestKey",decision,ciphertext,
        created_at AS "createdAt",updated_at AS "updatedAt",expires_at AS "expiresAt"
      FROM content_safety_drafts
      WHERE user_id=${userId}::uuid AND target_id=${targetId}::uuid
        AND kind='INTERACTION' AND expires_at>CURRENT_TIMESTAMP
      ORDER BY created_at DESC,id DESC LIMIT 100`;
    return rows.map(({ ciphertext, requestKey, ...row }) => {
      void requestKey;
      return { ...row, snapshot: this.decrypt(row.id, userId, ciphertext) };
    });
  }

  async replaceInteraction(userId: string, id: string, targetId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='INTERACTION'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceMakeupRequest(userId: string, id: string, targetId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='MAKEUP_ACTION'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceMakeupReview(userId: string, id: string, requestId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='MAKEUP_ACTION'
        AND target_id=${requestId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceReportCreate(userId: string, id: string, targetId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='REPORT_ACTION'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceGroupManagement(userId: string, id: string, groupId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='GROUP_MANAGEMENT'
        AND target_id=${groupId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceReportReview(
    userId: string,
    id: string,
    reportId: string,
    updatedAt: Date,
    snapshot: object,
  ) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='REPORT_ACTION'
        AND target_id=${reportId}::uuid AND updated_at=${updatedAt}
        AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw conflict();
  }

  async replaceActivityCreate(userId: string, id: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='ACTIVITY_EDIT'
        AND target_id IS NULL AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceUploadIntent(
    userId: string,
    id: string,
    targetId: string | null,
    snapshot: object,
  ): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='UPLOAD_INTENT'
        AND target_id IS NOT DISTINCT FROM ${targetId}::uuid
        AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceCategoryEdit(
    userId: string,
    id: string,
    groupId: string,
    snapshot: object,
  ): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='CATEGORY_EDIT'
        AND target_id=${groupId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceCategoryCreate(userId: string, id: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='CATEGORY_EDIT'
        AND target_id IS NULL AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceHelp(userId: string, id: string, targetId: string, snapshot: object): Promise<void> {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='HELP_EDIT'
        AND target_id=${targetId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async replaceCheckinAction(
    userId: string,
    id: string,
    targetId: string,
    updatedAt: Date,
    snapshot: object,
  ) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='CHECKIN_ACTION'
        AND target_id=${targetId}::uuid AND updated_at=${updatedAt}
        AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw conflict();
  }

  async replaceCheckinSubmission(
    userId: string,
    id: string,
    activityId: string,
    updatedAt: Date,
    snapshot: object,
  ) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='CHECKIN_SUBMISSION'
        AND target_id=${activityId}::uuid AND updated_at=${updatedAt}
        AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw conflict();
  }

  async replaceSigninSession(userId: string, id: string, activityId: string, snapshot: object) {
    const plain = JSON.stringify(snapshot);
    if (Buffer.byteLength(plain) > 8192) throw conflict();
    const ciphertext = this.encrypt(id, userId, plain);
    const changed = await this.db.$executeRaw`
      UPDATE content_safety_drafts SET ciphertext=${ciphertext},
        updated_at=GREATEST(CURRENT_TIMESTAMP,updated_at + INTERVAL '1 millisecond')
      WHERE id=${id}::uuid AND user_id=${userId}::uuid AND kind='SIGNIN_EDIT'
        AND target_id=${activityId}::uuid AND expires_at>CURRENT_TIMESTAMP`;
    if (changed !== 1) throw hidden();
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const changed = await this.db.$executeRaw`
      DELETE FROM content_safety_drafts WHERE id=${id}::uuid AND user_id=${userId}::uuid`;
    return changed === 1;
  }

  async cleanupExpired(): Promise<number> {
    return this.db.$executeRaw`
      DELETE FROM content_safety_drafts WHERE id IN (
        SELECT id FROM content_safety_drafts WHERE expires_at<=CURRENT_TIMESTAMP
        ORDER BY expires_at,id LIMIT 100 FOR UPDATE SKIP LOCKED)`;
  }
}
