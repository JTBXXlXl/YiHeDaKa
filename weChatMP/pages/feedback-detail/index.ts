import {
  canCancelTicket,
  canReopenTicket,
  canReplyTicket,
  displayContactPhone,
  feedbackCategoryLabel,
  feedbackCopy,
  feedbackPriorityLabel,
  feedbackService,
  feedbackStatusLabel,
  isUserVisibleMessage,
  mapFeedbackError,
  validateReopenReason,
  validateReplyInput,
  type FeedbackMessage,
  type FeedbackTicketDetail,
} from '../../services/feedback';
import { newIdempotencyKey } from '../../utils/idempotency';

interface MessageRow extends FeedbackMessage {
  senderLabel: string;
  timeLabel: string;
  isMine: boolean;
}

function formatTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mm = `${date.getMinutes()}`.padStart(2, '0');
  return `${m}-${d} ${hh}:${mm}`;
}

function senderLabel(type?: string | null): string {
  const key = String(type || '').toUpperCase();
  if (key === 'USER') return '我';
  if (key === 'STAFF') return '客服';
  if (key === 'SYSTEM') return '系统';
  return '消息';
}

function toMessages(ticket?: FeedbackTicketDetail | null): MessageRow[] {
  const rows = (ticket?.messages || []).filter(isUserVisibleMessage);
  return rows.map((row) => ({
    ...row,
    senderLabel: senderLabel(row.senderType),
    timeLabel: formatTime(row.createdAt),
    isMine: String(row.senderType || '').toUpperCase() === 'USER',
  }));
}

Page({
  data: {
    id: '',
    loading: true,
    busy: false,
    error: '',
    notice: '',
    ticket: null as FeedbackTicketDetail | null,
    categoryLabel: '',
    statusLabel: '',
    priorityLabel: '',
    phoneLabel: '',
    messages: [] as MessageRow[],
    canCancel: false,
    canReply: false,
    canReopen: false,
    replyBody: '',
    waitingHint: feedbackCopy.waitingUser as string,
    resolvedHint: feedbackCopy.resolved as string,
    closedHint: feedbackCopy.closed as string,
  },

  onLoad(options: { id?: string }) {
    const id = String(options.id || '').trim();
    if (!id) {
      this.setData({ loading: false, error: '缺少工单 ID' });
      return;
    }
    this.setData({ id });
    void this.load();
  },

  onPullDownRefresh() {
    void this.load().finally(() => wx.stopPullDownRefresh());
  },

  applyTicket(ticket: FeedbackTicketDetail) {
    const status = String(ticket.status || '').toUpperCase();
    this.setData({
      loading: false,
      ticket,
      categoryLabel: feedbackCategoryLabel(ticket.category),
      statusLabel: feedbackStatusLabel(ticket.status),
      priorityLabel: feedbackPriorityLabel(ticket.priority),
      phoneLabel: displayContactPhone(ticket),
      messages: toMessages(ticket),
      canCancel: canCancelTicket(status),
      canReply: canReplyTicket(status),
      canReopen: canReopenTicket(status),
      error: '',
    });
  },

  async load() {
    if (!this.data.id) return;
    this.setData({ loading: true, error: '' });
    try {
      const ticket = await feedbackService.get(this.data.id);
      this.applyTicket(ticket);
    } catch (error) {
      this.setData({ loading: false, error: mapFeedbackError(error) });
    }
  },

  onReplyInput(event: WechatMiniprogram.Input) {
    this.setData({ replyBody: event.detail.value });
  },

  async onReply() {
    if (this.data.busy || !this.data.canReply) return;
    const invalid = validateReplyInput(this.data.replyBody);
    if (invalid) {
      this.setData({ notice: invalid });
      return;
    }
    this.setData({ busy: true, notice: '' });
    try {
      const key = await newIdempotencyKey('feedback-reply');
      const ticket = await feedbackService.reply(
        this.data.id,
        { body: this.data.replyBody.trim() },
        key,
      );
      this.setData({ replyBody: '' });
      this.applyTicket(ticket);
      wx.showToast({ title: '已补充', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapFeedbackError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  onCancel() {
    if (this.data.busy || !this.data.canCancel) return;
    wx.showModal({
      title: '取消反馈',
      content: feedbackCopy.cancelConfirm,
      success: (result) => {
        if (result.confirm) void this.doCancel();
      },
    });
  },

  async doCancel() {
    this.setData({ busy: true, notice: '' });
    try {
      const key = await newIdempotencyKey('feedback-cancel');
      const ticket = await feedbackService.cancel(this.data.id, key);
      this.applyTicket(ticket);
      wx.showToast({ title: '已取消', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapFeedbackError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  onReopen() {
    if (this.data.busy || !this.data.canReopen) return;
    wx.showModal({
      title: '申请重开',
      editable: true,
      placeholderText: feedbackCopy.reopenPrompt,
      success: (result) => {
        if (!result.confirm) return;
        const reason = String(result.content || '').trim();
        const invalid = validateReopenReason(reason);
        if (invalid) {
          this.setData({ notice: invalid });
          return;
        }
        void this.doReopen(reason);
      },
    });
  },

  async doReopen(reason: string) {
    this.setData({ busy: true, notice: '' });
    try {
      const key = await newIdempotencyKey('feedback-reopen');
      const ticket = await feedbackService.reopen(this.data.id, reason, key);
      this.applyTicket(ticket);
      wx.showToast({ title: '已重开', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapFeedbackError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
