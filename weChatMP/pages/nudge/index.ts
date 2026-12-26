import { activityService } from '../../services/activities';
import {
  canNudgeActivity,
  candidateDisplayName,
  formatNextAllowedAt,
  mapNudgeError,
  nudgeCopy,
  nudgeDetailStatusLabel,
  nudgeReasonLabel,
  nudgeService,
  type NudgeBatch,
  type NudgeCandidate,
} from '../../services/nudges';
import { authStore } from '../../stores/auth';
import { harvestSubscribeQuota } from '../../services/reminders';

interface ListItem extends NudgeCandidate {
  displayName: string;
  avatarInitial: string;
  reasonLabel: string;
  nextHint: string;
}

interface ResultDetailRow {
  recipientId: string;
  name: string;
  statusLabel: string;
  reasonLabel: string;
}

interface HistoryRow {
  id: string;
  line: string;
}

function toListItem(row: NudgeCandidate): ListItem {
  const displayName = candidateDisplayName(row);
  return {
    ...row,
    displayName,
    avatarInitial: Array.from(displayName.trim())[0] || '成',
    reasonLabel: row.canSend ? '' : nudgeReasonLabel(row.reason),
    nextHint: row.canSend ? '' : formatNextAllowedAt(row.nextAllowedAt),
  };
}

function batchLine(batch: NudgeBatch): string {
  const created =
    typeof batch.createdAt === 'string'
      ? batch.createdAt.slice(0, 16).replace('T', ' ')
      : '';
  return `${created || '批次'} · 请求 ${batch.requestedCount} · 成功 ${batch.sentCount} · 跳过 ${batch.skippedCount} · 失败 ${batch.failedCount}`;
}

Page({
  data: {
    activityId: '',
    activityTitle: '',
    loading: true,
    busy: false,
    error: '',
    view: 'list' as 'list' | 'result',
    businessDate: '',
    total: 0,
    sendableCount: 0,
    items: [] as ListItem[],
    history: [] as HistoryRow[],
    result: null as NudgeBatch | null,
    resultSummary: '',
    resultDetails: [] as ResultDetailRow[],
    pageTitle: nudgeCopy.pageTitle as string,
    emptyLabel: nudgeCopy.empty as string,
    sendableZero: nudgeCopy.sendableZero as string,
    batchCta: nudgeCopy.batchCta as string,
    singleCta: nudgeCopy.singleCta as string,
    help: nudgeCopy.help as string,
    backToListLabel: nudgeCopy.backToList as string,
    historyTitle: nudgeCopy.historyTitle as string,
    nameById: {} as Record<string, string>,
  },

  onLoad(options: { activityId?: string }) {
    const activityId = String(options.activityId || '').trim();
    if (!activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ activityId });
    void this.load();
  },

  onPullDownRefresh() {
    void this.load().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    if (this.data.activityId && !this.data.loading && this.data.view === 'list') {
      void this.loadCandidatesOnly();
    }
  },

  async load() {
    const { activityId } = this.data;
    this.setData({ loading: true, error: '', view: 'list' });
    try {
      const activity = await activityService.get(activityId);
      const selfId = authStore.getState().user?.id;
      if (!canNudgeActivity(activity, selfId)) {
        this.setData({
          loading: false,
          error: nudgeCopy.forbidden,
          activityTitle: activity.title || '打卡活动',
        });
        return;
      }
      const [candidates, history] = await Promise.all([
        nudgeService.candidates(activityId, 1, 100),
        nudgeService.list(activityId, 1, 5).catch(() => null),
      ]);
      const items = (candidates.items || []).map(toListItem);
      const nameById: Record<string, string> = {};
      items.forEach((item) => {
        nameById[item.userId] = item.displayName;
      });
      this.setData({
        loading: false,
        activityTitle: activity.title || '打卡活动',
        businessDate: candidates.businessDate || '',
        total: candidates.total || 0,
        sendableCount: candidates.sendableCount || 0,
        items,
        nameById,
        history: (history?.items || []).map((row) => ({
          id: row.id,
          line: batchLine(row),
        })),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapNudgeError(error) });
    }
  },

  async loadCandidatesOnly() {
    const { activityId } = this.data;
    try {
      const candidates = await nudgeService.candidates(activityId, 1, 100);
      const items = (candidates.items || []).map(toListItem);
      const nameById: Record<string, string> = { ...this.data.nameById };
      items.forEach((item) => {
        nameById[item.userId] = item.displayName;
      });
      this.setData({
        businessDate: candidates.businessDate || '',
        total: candidates.total || 0,
        sendableCount: candidates.sendableCount || 0,
        items,
        nameById,
        error: '',
      });
    } catch (error) {
      this.setData({ error: mapNudgeError(error) });
    }
  },

  async onSingleNudge(e: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const id = String(e.currentTarget.dataset.id || '');
    const name = String(e.currentTarget.dataset.name || '该成员');
    const canSend = e.currentTarget.dataset.cansend;
    if (!id || canSend === false || canSend === 'false') return;
    await harvestSubscribeQuota();
    wx.showModal({
      title: '确认催办',
      content: nudgeCopy.singleConfirm(name),
      confirmText: '发送',
      success: (res) => {
        if (res.confirm) void this.submit({ mode: 'SINGLE', recipientId: id });
      },
    });
  },

  async onBatchNudge() {
    if (this.data.busy || this.data.sendableCount <= 0) return;
    await harvestSubscribeQuota();
    wx.showModal({
      title: '批量催办',
      content: nudgeCopy.batchConfirm(this.data.sendableCount),
      confirmText: '发送',
      success: (res) => {
        if (res.confirm) void this.submit({ mode: 'INCOMPLETE' });
      },
    });
  },

  async submit(body: { mode: 'SINGLE' | 'INCOMPLETE'; recipientId?: string }) {
    const { activityId } = this.data;
    this.setData({ busy: true, error: '' });
    try {
      const batch = await nudgeService.create(activityId, body);
      const nameById = this.data.nameById;
      const resultDetails: ResultDetailRow[] = (batch.details || []).map((row) => ({
        recipientId: row.recipientId,
        name: nameById[row.recipientId] || candidateDisplayName({ nickname: null, userId: row.recipientId }),
        statusLabel: nudgeDetailStatusLabel(row.status),
        reasonLabel: nudgeReasonLabel(row.reason),
      }));
      this.setData({
        busy: false,
        view: 'result',
        result: batch,
        resultSummary: nudgeCopy.summary(batch.sentCount, batch.skippedCount, batch.failedCount),
        resultDetails,
      });
    } catch (error) {
      this.setData({ busy: false, error: mapNudgeError(error) });
      wx.showToast({ title: mapNudgeError(error), icon: 'none' });
    }
  },

  backToList() {
    this.setData({ view: 'list', result: null, resultDetails: [], resultSummary: '' });
    void this.load();
  },
});
