import { activityService } from '../../services/activities';
import {
  contentReportService,
  mapReportError,
  reportCopy,
  reportReasonLabel,
  reportStatusLabel,
  reportTargetLabel,
  type ContentReport,
  type ReportAction,
} from '../../services/content-reports';

interface ReportRow extends ContentReport {
  targetLabel: string;
  reasonLabel: string;
  statusLabel: string;
  canReview: boolean;
  canSoftDelete: boolean;
}

function toRow(row: ContentReport): ReportRow {
  const status = String(row.status || '').toUpperCase();
  const targetType = String(row.targetType || '').toUpperCase();
  return {
    ...row,
    targetLabel: reportTargetLabel(row.targetType),
    reasonLabel: reportReasonLabel(row.reason),
    statusLabel: reportStatusLabel(row.status),
    canReview: status === 'OPEN' || status === 'IN_REVIEW',
    canSoftDelete: targetType === 'CHECKIN_COMMENT' || targetType === 'CHECKIN_REVIEW',
  };
}

Page({
  data: {
    activityId: '',
    activityTitle: '',
    loading: true,
    error: '',
    busyId: '',
    items: [] as ReportRow[],
    emptyLabel: reportCopy.empty as string,
    hideLabel: reportCopy.resolveHide as string,
    noneLabel: reportCopy.resolveNone as string,
    deleteLabel: reportCopy.resolveDelete as string,
  },

  onLoad(options: { activityId?: string }) {
    const activityId = String(options.activityId || '').trim();
    if (!activityId) {
      this.setData({ loading: false, error: '缺少任务 ID' });
      return;
    }
    this.setData({ activityId });
    void this.load();
  },

  onPullDownRefresh() {
    void this.load().finally(() => wx.stopPullDownRefresh());
  },

  async load() {
    const { activityId } = this.data;
    this.setData({ loading: true, error: '' });
    try {
      const [activity, rows] = await Promise.all([
        activityService.get(activityId).catch(() => null),
        contentReportService.listByActivity(activityId),
      ]);
      this.setData({
        loading: false,
        activityTitle: activity?.title || '打卡任务',
        items: (rows || []).map(toRow),
      });
    } catch (error) {
      this.setData({ loading: false, error: mapReportError(error) });
    }
  },

  onResolve(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const action = String(event.currentTarget.dataset.action || '') as ReportAction;
    if (!id || !action) return;
    const title = action === 'HIDE' ? '确认屏蔽？' : action === 'DELETE_SOFT' ? '确认软删？' : '确认处理？';
    wx.showModal({
      title,
      content: '处理后将通知举报人；普通成员不再看到正文。',
      success: ({ confirm }) => {
        if (confirm) void this.review(id, 'RESOLVED', action);
      },
    });
  },

  onReject(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.showModal({
      title: '驳回举报',
      content: '将标记为不处理并通知举报人。',
      success: ({ confirm }) => {
        if (confirm) void this.review(id, 'REJECTED', 'NO_ACTION');
      },
    });
  },

  async review(id: string, status: 'RESOLVED' | 'REJECTED', action: ReportAction) {
    this.setData({ busyId: id, error: '' });
    try {
      await contentReportService.review(id, { status, action });
      wx.showToast({ title: '已处理', icon: 'success' });
      await this.load();
    } catch (error) {
      this.setData({ error: mapReportError(error) });
      wx.showToast({ title: mapReportError(error), icon: 'none' });
    } finally {
      this.setData({ busyId: '' });
    }
  },
});
