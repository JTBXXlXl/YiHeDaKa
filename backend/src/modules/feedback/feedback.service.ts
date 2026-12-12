import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileStatus, Prisma, UploadCategory } from '@prisma/client';
import {
  encryptPhone,
  resolvePhoneEncryptionKeys,
} from '../../common/crypto/phone-crypto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { ContentSafetyService } from '../content-safety/content-safety.service';
import {
  CreateFeedbackMessageDto,
  CreateFeedbackTicketDto,
  FeedbackTicketQueryDto,
  ReopenFeedbackTicketDto,
} from './feedback.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '工单不存在', HttpStatus.NOT_FOUND);
const conflict = (message: string) =>
  new AppException(ErrorCode.CONFLICT, message, HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

const CLIENT_CONTEXT_KEYS = new Set([
  'pagePath',
  'activityId',
  'groupId',
  'requestId',
  'env',
  'libVersion',
]);

@Injectable()
export class FeedbackService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() private readonly safety?: ContentSafetyService,
  ) {}

  async create(userId: string, input: CreateFeedbackTicketDto, requestKey: string, requestId: string) {
    if (!/^[A-Za-z0-9._-]{8,80}$/.test(requestKey)) throw invalid('Idempotency-Key 无效');
    const subject = input.subject.trim();
    const description = input.description.trim();
    if (![...subject].length || [...subject].length > 40) throw invalid('标题须为 1–40 字');
    if (![...description].length || [...description].length > 2000)
      throw invalid('描述须为 1–2000 字');
    const fileIds = [...new Set(input.attachmentFileIds ?? [])];
    if (fileIds.length > 3) throw invalid('附件最多 3 张');
    const phone = this.normalizePhone(input.contactPhone);
    const clientContext = this.sanitizeClientContext(input.clientContext);
    const priority = input.category === 'OTHER' ? 'P3' : 'P2';
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify([
          input.category,
          subject,
          description,
          phone?.normalized ?? null,
          clientContext,
          fileIds,
        ]),
      )
      .digest('hex');

    const prior = await this.db.feedbackTicket.findUnique({
      where: { userId_requestKey: { userId, requestKey } },
    });
    if (prior) {
      if (prior.requestHash !== requestHash) throw conflict('幂等键已用于其他工单');
      return this.presentTicket(prior);
    }
    await this.safety?.assertTextAllowed(userId, 2, subject);
    await this.safety?.assertTextAllowed(userId, 2, description);

    return this.db.$transaction(async (tx) => {
      const existing = await tx.feedbackTicket.findUnique({
        where: { userId_requestKey: { userId, requestKey } },
      });
      if (existing) {
        if (existing.requestHash !== requestHash) throw conflict('幂等键已用于其他工单');
        return this.presentTicket(existing);
      }

      const ticketId = randomUUID();
      const messageId = randomUUID();
      const ticket = await tx.feedbackTicket.create({
        data: {
          id: ticketId,
          userId,
          requestKey,
          requestHash,
          category: input.category,
          status: 'OPEN',
          priority,
          subject,
          description,
          contactPhoneCiphertext: phone?.ciphertext,
          contactPhoneMasked: phone?.masked,
          clientContext: clientContext ?? Prisma.JsonNull,
          messages: {
            create: {
              id: messageId,
              senderType: 'USER',
              senderId: userId,
              body: description,
            },
          },
        },
      });
      await this.bindAttachments(tx, {
        ticketId,
        messageId,
        userId,
        fileIds,
        allowEmpty: true,
      });

      await this.audit.write(
        {
          actorId: userId,
          action: 'FEEDBACK_TICKET_CREATED',
          targetType: 'FeedbackTicket',
          targetId: ticket.id,
          requestId,
        },
        tx,
      );
      return this.presentTicket(ticket);
    });
  }

  async list(userId: string, query: FeedbackTicketQueryDto) {
    const where: Prisma.FeedbackTicketWhereInput = {
      userId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, items] = await this.db.$transaction([
      this.db.feedbackTicket.count({ where }),
      this.db.feedbackTicket.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: items.map((row) => this.presentTicket(row)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async detail(userId: string, ticketId: string) {
    const ticket = await this.requireOwnTicket(ticketId, userId);
    const [messages, attachments] = await Promise.all([
      this.db.feedbackMessage.findMany({
        where: { ticketId, senderType: { not: 'STAFF_INTERNAL' } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.db.feedbackAttachment.findMany({
        where: { ticketId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, fileId: true, messageId: true, purpose: true, createdAt: true },
      }),
    ]);
    return {
      ...this.presentTicket(ticket),
      messages: messages.map((row) => ({
        id: row.id,
        senderType: row.senderType,
        senderId: row.senderId,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
      })),
      attachments: attachments.map((row) => ({
        id: row.id,
        fileId: row.fileId,
        messageId: row.messageId,
        purpose: row.purpose,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async addMessage(
    userId: string,
    ticketId: string,
    input: CreateFeedbackMessageDto,
    requestId: string,
  ) {
    const body = input.body.trim();
    if (![...body].length || [...body].length > 2000) throw invalid('消息须为 1–2000 字');
    const fileIds = [...new Set(input.attachmentFileIds ?? [])];
    if (fileIds.length > 3) throw invalid('附件最多 3 张');

    await this.safety?.assertTextAllowed(userId, 2, body);

    return this.db.$transaction(async (tx) => {
      const ticket = await this.lockOwnTicket(tx, ticketId, userId);
      if (!['OPEN', 'IN_PROGRESS', 'WAITING_USER'].includes(ticket.status))
        throw conflict('当前状态不可补充消息');
      const messageId = randomUUID();
      const message = await tx.feedbackMessage.create({
        data: {
          id: messageId,
          ticketId,
          senderType: 'USER',
          senderId: userId,
          body,
        },
      });
      await this.bindAttachments(tx, {
        ticketId,
        messageId,
        userId,
        fileIds,
        allowEmpty: true,
      });
      const nextStatus = ticket.status === 'WAITING_USER' ? 'IN_PROGRESS' : ticket.status;
      if (nextStatus !== ticket.status) {
        await tx.feedbackTicket.update({
          where: { id: ticketId },
          data: { status: nextStatus },
        });
        await tx.feedbackMessage.create({
          data: {
            ticketId,
            senderType: 'SYSTEM',
            body: '已收到你的补充，工单继续处理',
          },
        });
      }
      await this.audit.write(
        {
          actorId: userId,
          action: 'FEEDBACK_MESSAGE_CREATED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return {
        id: message.id,
        ticketId,
        senderType: message.senderType,
        body: message.body,
        status: nextStatus,
        createdAt: message.createdAt.toISOString(),
      };
    });
  }

  async cancel(userId: string, ticketId: string, requestId: string) {
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lockOwnTicket(tx, ticketId, userId);
      if (ticket.status === 'CLOSED' && ticket.resolution === 'USER_CANCELLED')
        return this.presentTicket(ticket);
      if (ticket.status !== 'OPEN') throw conflict('仅待接单工单可取消');
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          status: 'CLOSED',
          resolution: 'USER_CANCELLED',
          closedAt: new Date(),
        },
      });
      await tx.feedbackMessage.create({
        data: {
          ticketId,
          senderType: 'SYSTEM',
          body: '你已取消该工单',
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'FEEDBACK_TICKET_CANCELLED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.presentTicket(updated);
    });
  }

  async reopen(
    userId: string,
    ticketId: string,
    input: ReopenFeedbackTicketDto,
    requestId: string,
  ) {
    const reason = input.reason.trim();
    if (![...reason].length || [...reason].length > 200) throw invalid('重开原因须为 1–200 字');
    await this.safety?.assertTextAllowed(userId, 2, reason);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lockOwnTicket(tx, ticketId, userId);
      if (!['RESOLVED', 'CLOSED'].includes(ticket.status))
        throw conflict('仅已解决或已关闭工单可重开');
      if (ticket.resolution === 'USER_CANCELLED' && ticket.status === 'CLOSED')
        throw conflict('已取消工单不可重开');
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          status: 'OPEN',
          reopenReason: reason,
          resolvedAt: null,
          closedAt: null,
          resolution: null,
        },
      });
      await tx.feedbackMessage.create({
        data: {
          ticketId,
          senderType: 'USER',
          senderId: userId,
          body: `申请重开：${reason}`,
        },
      });
      await tx.feedbackMessage.create({
        data: {
          ticketId,
          senderType: 'SYSTEM',
          body: '工单已重开',
        },
      });
      await this.audit.write(
        {
          actorId: userId,
          action: 'FEEDBACK_TICKET_REOPENED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.presentTicket(updated);
    });
  }

  private async requireOwnTicket(ticketId: string, userId: string) {
    const ticket = await this.db.feedbackTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || ticket.userId !== userId) throw hidden();
    return ticket;
  }

  private async lockOwnTicket(tx: Prisma.TransactionClient, ticketId: string, userId: string) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        userId: string;
        status: string;
        resolution: string | null;
        requestKey: string;
        requestHash: string;
        category: string;
        priority: string;
        subject: string;
        description: string;
        contactPhoneCiphertext: string | null;
        contactPhoneMasked: string | null;
        clientContext: Prisma.JsonValue | null;
        assigneeId: string | null;
        reopenReason: string | null;
        firstResolvedAt: Date | null;
        resolvedAt: Date | null;
        closedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
      }>
    >`
      SELECT id, user_id AS "userId", status, resolution, request_key AS "requestKey",
        request_hash AS "requestHash", category, priority, subject, description,
        contact_phone_ciphertext AS "contactPhoneCiphertext",
        contact_phone_masked AS "contactPhoneMasked", client_context AS "clientContext",
        assignee_id AS "assigneeId", reopen_reason AS "reopenReason",
        first_resolved_at AS "firstResolvedAt", resolved_at AS "resolvedAt",
        closed_at AS "closedAt", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM feedback_tickets
      WHERE id = ${ticketId}::uuid
      FOR UPDATE
    `;
    const ticket = rows[0];
    if (!ticket || ticket.userId !== userId) throw hidden();
    return ticket;
  }

  private async bindAttachments(
    tx: Prisma.TransactionClient,
    input: {
      ticketId: string;
      messageId: string;
      userId: string;
      fileIds: string[];
      allowEmpty: boolean;
    },
  ) {
    if (input.fileIds.length === 0) {
      if (!input.allowEmpty) throw invalid('附件无效');
      return;
    }
    const rows = await tx.$queryRaw<
      Array<{ id: string; ownerId: string; activityId: string | null; category: string; status: string }>
    >`
      SELECT f.id, f.owner_id AS "ownerId", f.activity_id AS "activityId",
        f.category::text, f.status::text
      FROM files f
      JOIN upload_sessions s ON s.id = f.upload_session_id
      WHERE f.id IN (${Prisma.join(input.fileIds.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY f.id
      FOR UPDATE OF f
    `;
    if (rows.length !== input.fileIds.length) throw hidden();
    if (
      rows.some(
        (row) =>
          row.ownerId !== input.userId ||
          row.activityId !== null ||
          row.category !== UploadCategory.IMAGE ||
          row.status !== FileStatus.UPLOADED,
      )
    )
      throw conflict('反馈附件不可用');
    const alreadyBound = await tx.feedbackAttachment.count({
      where: { fileId: { in: input.fileIds } },
    });
    if (alreadyBound > 0) throw conflict('附件已被绑定');
    const ticketCount = await tx.feedbackAttachment.count({ where: { ticketId: input.ticketId } });
    if (ticketCount + input.fileIds.length > 3) throw conflict('工单附件总数不可超过 3');
    await tx.file.updateMany({
      where: { id: { in: input.fileIds } },
      data: { status: FileStatus.BOUND },
    });
    await tx.feedbackAttachment.createMany({
      data: input.fileIds.map((fileId) => ({
        ticketId: input.ticketId,
        messageId: input.messageId,
        fileId,
        purpose: 'FEEDBACK_ATTACHMENT',
      })),
    });
  }

  private presentTicket(ticket: {
    id: string;
    category: string;
    status: string;
    priority: string;
    subject: string;
    description: string;
    contactPhoneMasked: string | null;
    clientContext: Prisma.JsonValue | null;
    resolution: string | null;
    reopenReason: string | null;
    firstResolvedAt: Date | null;
    resolvedAt: Date | null;
    closedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: ticket.id,
      category: ticket.category,
      status: ticket.status,
      priority: ticket.priority,
      subject: ticket.subject,
      description: ticket.description,
      contactPhoneMasked: ticket.contactPhoneMasked,
      clientContext: ticket.clientContext,
      resolution: ticket.resolution,
      reopenReason: ticket.reopenReason,
      firstResolvedAt: ticket.firstResolvedAt?.toISOString() ?? null,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      closedAt: ticket.closedAt?.toISOString() ?? null,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    };
  }

  private sanitizeClientContext(raw?: Record<string, unknown>) {
    if (!raw) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!CLIENT_CONTEXT_KEYS.has(key)) continue;
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > 200) continue;
      out[key] = trimmed;
    }
    return Object.keys(out).length ? out : undefined;
  }

  private normalizePhone(raw?: string) {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const digits = raw.replace(/[^\d+]/g, '');
    if (digits.length < 6 || digits.length > 20) throw invalid('联系电话格式无效');
    const visible = digits.replace(/\D/g, '');
    const masked =
      visible.length >= 4 ? `${'*'.repeat(Math.max(4, visible.length - 4))}${visible.slice(-4)}` : '****';
    return { normalized: digits, ciphertext: this.encrypt(digits), masked };
  }

  private encrypt(value: string): string {
    const keys = resolvePhoneEncryptionKeys(
      this.config.get('PHONE_ENCRYPTION_KEY', { infer: true }),
      this.config.get('PHONE_ENCRYPTION_KEY_PREVIOUS', { infer: true }),
    );
    if (!keys[0])
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '联系电话加密尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return encryptPhone(value, keys[0]);
  }
}
