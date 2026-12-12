import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  PhoneCryptoError,
  decryptPhone,
  resolvePhoneEncryptionKeys,
} from '../../common/crypto/phone-crypto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { FEEDBACK_STAFF_ROLES } from '../platform/platform-role.constants';
import { PlatformRoleService } from '../platform/platform-role.service';
import {
  StaffAssignDto,
  StaffCloseDto,
  StaffFeedbackQueryDto,
  StaffNoteDto,
  StaffPriorityDto,
  StaffReplyDto,
  StaffReopenDto,
  StaffResolveDto,
} from './staff-feedback.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '工单不存在', HttpStatus.NOT_FOUND);
const conflict = (message: string) =>
  new AppException(ErrorCode.CONFLICT, message, HttpStatus.CONFLICT);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

@Injectable()
export class StaffFeedbackService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly roles: PlatformRoleService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  private async requireStaff(userId: string) {
    await this.roles.requireAny(userId, FEEDBACK_STAFF_ROLES, '无反馈工单处理权限');
  }

  async list(actorId: string, query: StaffFeedbackQueryDto) {
    await this.requireStaff(actorId);
    const where: Prisma.FeedbackTicketWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
    };
    const [total, items] = await this.db.$transaction([
      this.db.feedbackTicket.count({ where }),
      this.db.feedbackTicket.findMany({
        where,
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: items.map((row) => this.present(row, false)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async detail(actorId: string, ticketId: string, requestId: string) {
    await this.requireStaff(actorId);
    const ticket = await this.db.feedbackTicket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw hidden();
    const [messages, attachments] = await Promise.all([
      this.db.feedbackMessage.findMany({
        where: { ticketId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.db.feedbackAttachment.findMany({
        where: { ticketId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    let contactPhone: string | null = null;
    if (ticket.contactPhoneCiphertext) {
      contactPhone = this.decrypt(ticket.contactPhoneCiphertext);
      await this.audit.write({
        actorId,
        action: 'FEEDBACK_CONTACT_PHONE_VIEWED',
        targetType: 'FeedbackTicket',
        targetId: ticketId,
        requestId,
      });
    }
    return {
      ...this.present(ticket, true),
      contactPhone,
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

  async claim(actorId: string, ticketId: string, requestId: string) {
    await this.requireStaff(actorId);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (ticket.status === 'IN_PROGRESS' && ticket.assigneeId === actorId)
        return this.present(ticket, true);
      if (ticket.status !== 'OPEN') throw conflict('仅待接单工单可领取');
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: { status: 'IN_PROGRESS', assigneeId: actorId },
      });
      await tx.feedbackMessage.create({
        data: { ticketId, senderType: 'SYSTEM', body: '客服已接单' },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_CLAIMED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async assign(actorId: string, ticketId: string, body: StaffAssignDto, requestId: string) {
    await this.requireStaff(actorId);
    const assigneeId = body.assigneeId ?? actorId;
    if (!(await this.roles.hasAny(assigneeId, FEEDBACK_STAFF_ROLES)))
      throw invalid('只能改派给客服或超管');
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (['RESOLVED', 'CLOSED'].includes(ticket.status)) throw conflict('已结束工单不可改派');
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          assigneeId,
          status: ticket.status === 'OPEN' ? 'IN_PROGRESS' : ticket.status,
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_ASSIGNED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
          metadata: { assigneeId },
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async setPriority(actorId: string, ticketId: string, body: StaffPriorityDto, requestId: string) {
    await this.requireStaff(actorId);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (ticket.priority === body.priority) return this.present(ticket, true);
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: { priority: body.priority },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_PRIORITY_CHANGED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
          metadata: { priority: body.priority },
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async reply(actorId: string, ticketId: string, body: StaffReplyDto, requestId: string) {
    await this.requireStaff(actorId);
    const text = body.body.trim();
    if (![...text].length || [...text].length > 2000) throw invalid('回复须为 1–2000 字');
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (!['OPEN', 'IN_PROGRESS', 'WAITING_USER'].includes(ticket.status))
        throw conflict('当前状态不可回复');
      const message = await tx.feedbackMessage.create({
        data: {
          ticketId,
          senderType: 'STAFF',
          senderId: actorId,
          body: text,
        },
      });
      if (ticket.status === 'OPEN') {
        await tx.feedbackTicket.update({
          where: { id: ticketId },
          data: { status: 'IN_PROGRESS', assigneeId: ticket.assigneeId ?? actorId },
        });
      }
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_STAFF_REPLIED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return {
        id: message.id,
        senderType: message.senderType,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
      };
    });
  }

  async note(actorId: string, ticketId: string, body: StaffNoteDto, requestId: string) {
    await this.requireStaff(actorId);
    const text = body.body.trim();
    if (![...text].length || [...text].length > 2000) throw invalid('备注须为 1–2000 字');
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, ticketId);
      const message = await tx.feedbackMessage.create({
        data: {
          ticketId,
          senderType: 'STAFF_INTERNAL',
          senderId: actorId,
          body: text,
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_INTERNAL_NOTE',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return {
        id: message.id,
        senderType: message.senderType,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
      };
    });
  }

  async waitUser(actorId: string, ticketId: string, requestId: string) {
    await this.requireStaff(actorId);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (ticket.status === 'WAITING_USER') return this.present(ticket, true);
      if (!['OPEN', 'IN_PROGRESS'].includes(ticket.status))
        throw conflict('当前状态不可转等待用户');
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          status: 'WAITING_USER',
          assigneeId: ticket.assigneeId ?? actorId,
        },
      });
      await tx.feedbackMessage.create({
        data: { ticketId, senderType: 'SYSTEM', body: '等待你的补充信息' },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_WAITING_USER',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async resolve(actorId: string, ticketId: string, body: StaffResolveDto, requestId: string) {
    await this.requireStaff(actorId);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (ticket.status === 'RESOLVED') return this.present(ticket, true);
      if (['CLOSED'].includes(ticket.status)) throw conflict('已关闭工单请先重开');
      const now = new Date();
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          status: 'RESOLVED',
          resolution: body.resolution?.trim() || ticket.resolution,
          resolvedAt: now,
          firstResolvedAt: ticket.firstResolvedAt ?? now,
          assigneeId: ticket.assigneeId ?? actorId,
        },
      });
      await tx.feedbackMessage.create({
        data: { ticketId, senderType: 'SYSTEM', body: '工单已标记解决' },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_RESOLVED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async close(actorId: string, ticketId: string, body: StaffCloseDto, requestId: string) {
    await this.requireStaff(actorId);
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (ticket.status === 'CLOSED') return this.present(ticket, true);
      if (!['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED'].includes(ticket.status))
        throw conflict('当前状态不可关闭');
      const now = new Date();
      const updated = await tx.feedbackTicket.update({
        where: { id: ticketId },
        data: {
          status: 'CLOSED',
          resolution: body.resolution?.trim() || ticket.resolution || 'STAFF_CLOSED',
          closedAt: now,
          resolvedAt: ticket.resolvedAt ?? (ticket.status === 'RESOLVED' ? now : ticket.resolvedAt),
          firstResolvedAt: ticket.firstResolvedAt,
          assigneeId: ticket.assigneeId ?? actorId,
        },
      });
      await tx.feedbackMessage.create({
        data: { ticketId, senderType: 'SYSTEM', body: '工单已关闭' },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_CLOSED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  async reopen(actorId: string, ticketId: string, body: StaffReopenDto, requestId: string) {
    await this.requireStaff(actorId);
    const reason = body.reason.trim();
    if (![...reason].length || [...reason].length > 200) throw invalid('重开原因须为 1–200 字');
    return this.db.$transaction(async (tx) => {
      const ticket = await this.lock(tx, ticketId);
      if (!['RESOLVED', 'CLOSED'].includes(ticket.status)) throw conflict('仅已结束工单可重开');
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
          senderType: 'STAFF',
          senderId: actorId,
          body: `客服重开：${reason}`,
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'FEEDBACK_TICKET_STAFF_REOPENED',
          targetType: 'FeedbackTicket',
          targetId: ticketId,
          requestId,
        },
        tx,
      );
      return this.present(updated, true);
    });
  }

  private async lock(tx: Prisma.TransactionClient, ticketId: string) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        userId: string;
        status: string;
        priority: string;
        category: string;
        subject: string;
        description: string;
        contactPhoneMasked: string | null;
        contactPhoneCiphertext: string | null;
        clientContext: Prisma.JsonValue | null;
        assigneeId: string | null;
        resolution: string | null;
        reopenReason: string | null;
        firstResolvedAt: Date | null;
        resolvedAt: Date | null;
        closedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
      }>
    >`
      SELECT id, user_id AS "userId", status, priority, category, subject, description,
        contact_phone_masked AS "contactPhoneMasked",
        contact_phone_ciphertext AS "contactPhoneCiphertext",
        client_context AS "clientContext", assignee_id AS "assigneeId",
        resolution, reopen_reason AS "reopenReason",
        first_resolved_at AS "firstResolvedAt", resolved_at AS "resolvedAt",
        closed_at AS "closedAt", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM feedback_tickets WHERE id = ${ticketId}::uuid FOR UPDATE
    `;
    if (!rows[0]) throw hidden();
    return rows[0];
  }

  private present(
    ticket: {
      id: string;
      userId?: string;
      category: string;
      status: string;
      priority: string;
      subject: string;
      description: string;
      contactPhoneMasked: string | null;
      clientContext: Prisma.JsonValue | null;
      assigneeId: string | null;
      resolution: string | null;
      reopenReason: string | null;
      firstResolvedAt: Date | null;
      resolvedAt: Date | null;
      closedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    },
    includeAssignee: boolean,
  ) {
    return {
      id: ticket.id,
      userId: ticket.userId,
      category: ticket.category,
      status: ticket.status,
      priority: ticket.priority,
      subject: ticket.subject,
      description: ticket.description,
      contactPhoneMasked: ticket.contactPhoneMasked,
      clientContext: ticket.clientContext,
      assigneeId: includeAssignee ? ticket.assigneeId : ticket.assigneeId,
      resolution: ticket.resolution,
      reopenReason: ticket.reopenReason,
      firstResolvedAt: ticket.firstResolvedAt?.toISOString() ?? null,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      closedAt: ticket.closedAt?.toISOString() ?? null,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    };
  }

  private decrypt(payload: string): string {
    const keys = resolvePhoneEncryptionKeys(
      this.config.get('PHONE_ENCRYPTION_KEY', { infer: true }),
      this.config.get('PHONE_ENCRYPTION_KEY_PREVIOUS', { infer: true }),
    );
    if (!keys.length)
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '联系电话解密尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    try {
      return decryptPhone(payload, keys);
    } catch (error) {
      if (error instanceof PhoneCryptoError && /损坏/.test(error.message)) {
        throw new AppException(
          ErrorCode.INTERNAL_ERROR,
          '联系电话密文损坏',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        '联系电话解密失败',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
