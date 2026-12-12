import { ROUTES } from '../../constants/routes';
import {
  canReopenTicket,
  displayContactPhone,
  type FeedbackMessage,
  type FeedbackPriority,
  type FeedbackTicketDetail,
} from '../../services/feedback';
import {
  canHandleTickets,
  feedbackCategoryLabel,
  feedbackPriorityLabel,
  feedbackStatusLabel,
  loadPlatformRoles,
  mapPlatformError,
  platformCopy,
  staffService,
} from '../../services/platform';
import { newIdempotencyKey } from '../../utils/idempotency';

interface MessageRow extends FeedbackMessage {
  senderLabel: string;
  timeLabel: string;
  isInternal: boolean;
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

function senderLabel(type?: string | null, internal?: boolean): string {
  if (internal) return '内部备注';
  const key = String(type || '').toUpperCase();
  if (key === 'USER') return '用户';
  if (key === 'STAFF') return '客服';
  if (key === 'STAFF_INTERNAL') return '内部备注';
  if (key === 'SYSTEM') return '系统';
  return '消息';
}

function toMessages(ticket?: FeedbackTicketDetail | null): MessageRow[] {
  return (ticket?.messages || []).map((row) => {
    const type = String(row.senderType || '').toUpperCase();
    const isInternal = type === 'STAFF_INTERNAL';
    return {
      ...row,
      senderLabel: senderLabel(row.senderType, isInternal),
      timeLabel: formatTime(row.createdAt),
      isInternal,
    };
  });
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
    replyBody: '',
    internalBody: '',
    canClaim: false,
    canAct: false,
    canReopen: false,
    priorities: [
      { value: 'P3', label: 'P3 低' },
      { value: 'P2', label: 'P2 中' },
      { value: 'P1', label: 'P1 高' },
      { value: 'P0', label: 'P0 紧急' },
    ],
    claimLabel: platformCopy.claim as string,
    replyLabel: platformCopy.reply as string,
    internalLabel: platformCopy.internalNote as string,
    internalHint: platformCopy.internalOnly as string,
    waitingLabel: platformCopy.waitingUser as string,
    resolveLabel: platformCopy.resolve as string,
    closeLabel: platformCopy.close as string,
    reopenLabel: platformCopy.reopen as string,
  },

  onLoad(options: { id?: string }) {
    const id = String(options.id || '').trim();
    if (!id) {
      this.setData({ loading: false, error: '缺少工单 ID' });
      return;
    }
    this.setData({ id });
    void this.guardAndLoad();
  },

  onPullDownRefresh() {
    void this.load().finally(() => wx.stopPullDownRefresh());
  },

  async guardAndLoad() {
    try {
      const roles = await loadPlatformRoles();
      if (!canHandleTickets(roles)) {
        wx.showToast({ title: platformCopy.noPermission, icon: 'none' });
        wx.navigateBack({ fail: () => wx.redirectTo({ url: ROUTES.platformOps }) });
        return;
      }
      await this.load();
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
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
      canClaim: status === 'OPEN',
      canAct: status === 'OPEN' || status === 'IN_PROGRESS' || status === 'WAITING_USER',
      canReopen: canReopenTicket(status),
      error: '',
    });
  },

  async load() {
    if (!this.data.id) return;
    this.setData({ loading: true, error: '' });
    try {
      const ticket = await staffService.getTicket(this.data.id);
      this.applyTicket(ticket);
    } catch (error) {
      this.setData({ loading: false, error: mapPlatformError(error) });
    }
  },

  onReplyInput(event: WechatMiniprogram.Input) {
    this.setData({ replyBody: event.detail.value });
  },

  onInternalInput(event: WechatMiniprogram.Input) {
    this.setData({ internalBody: event.detail.value });
  },

  async runAction(runner: () => Promise<FeedbackTicketDetail>) {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '' });
    try {
      const ticket = await runner();
      this.applyTicket(ticket);
      wx.showToast({ title: '已更新', icon: 'success' });
    } catch (error) {
      this.setData({ notice: mapPlatformError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  onClaim() {
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-claim');
      return staffService.claim(this.data.id, key);
    });
  },

  onReply() {
    const body = this.data.replyBody.trim();
    if (!body) {
      this.setData({ notice: '请填写公开回复' });
      return;
    }
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-reply');
      const ticket = await staffService.reply(this.data.id, { body }, key);
      this.setData({ replyBody: '' });
      return ticket;
    });
  },

  onInternal() {
    const body = this.data.internalBody.trim();
    if (!body) {
      this.setData({ notice: '请填写内部备注' });
      return;
    }
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-internal');
      const ticket = await staffService.note(this.data.id, body, key);
      this.setData({ internalBody: '' });
      return ticket;
    });
  },

  onWaiting() {
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-waiting');
      return staffService.waitingUser(this.data.id, key);
    });
  },

  onResolve() {
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-resolve');
      return staffService.resolve(this.data.id, key);
    });
  },

  onClose() {
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-close');
      return staffService.close(this.data.id, key);
    });
  },

  onReopen() {
    wx.showModal({
      title: '重开工单',
      editable: true,
      placeholderText: '请填写原因（1–200 字）',
      success: (result) => {
        if (!result.confirm) return;
        const reason = String(result.content || '').trim();
        if (!reason) {
          this.setData({ notice: '请填写重开原因' });
          return;
        }
        void this.runAction(async () => {
          const key = await newIdempotencyKey('staff-reopen');
          return staffService.reopen(this.data.id, reason, key);
        });
      },
    });
  },

  onPriority(event: WechatMiniprogram.TouchEvent) {
    const priority = String(event.currentTarget.dataset.value || '') as FeedbackPriority;
    if (!priority) return;
    void this.runAction(async () => {
      const key = await newIdempotencyKey('staff-priority');
      return staffService.setPriority(this.data.id, priority, key);
    });
  },
});
