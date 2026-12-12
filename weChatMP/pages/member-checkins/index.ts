import { ROUTES } from '../../constants/routes';
import { statusLabel } from '../../services/checkin-history';
import { groupService, memberDisplayName } from '../../services/groups';
import {
  canViewMemberCheckins,
  mapMemberCheckinError,
  memberAudioBadge,
  memberCheckinCopy,
  memberCheckinService,
  type MemberCheckinItem,
} from '../../services/group-member-checkins';

type StatusTone = 'status-chip--ok' | 'status-chip--muted' | 'status-chip--danger';

interface MemberCheckinRow extends MemberCheckinItem {
  audioBadge: string;
  statusLabel: string;
  statusTone: StatusTone;
  monthLabel: string;
  dayLabel: string;
  flagList: string[];
}

function statusToneOf(status: string): StatusTone {
  if (status === 'VALID') return 'status-chip--ok';
  if (status === 'DELETED' || status === 'VOIDED') return 'status-chip--danger';
  return 'status-chip--muted';
}

function splitTargetDate(raw: string): { monthLabel: string; dayLabel: string } {
  const text = (raw || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) {
    return { monthLabel: '日期', dayLabel: text.slice(0, 2) || '—' };
  }
  return {
    monthLabel: `${Number(match[2])}月`,
    dayLabel: String(Number(match[3])),
  };
}

function buildFlagList(item: MemberCheckinItem & { audioBadge: string }): string[] {
  const flags: string[] = [];
  if (item.hasText) flags.push('文字');
  if (item.hasImages) flags.push('图片');
  if (item.audioBadge) flags.push(item.audioBadge);
  return flags;
}

function mapRow(item: MemberCheckinItem): MemberCheckinRow {
  const audioBadge = memberAudioBadge(item);
  const dateParts = splitTargetDate(item.targetDate);
  return {
    ...item,
    audioBadge,
    statusLabel: statusLabel(item.status),
    statusTone: statusToneOf(item.status),
    monthLabel: dateParts.monthLabel,
    dayLabel: dateParts.dayLabel,
    flagList: buildFlagList({ ...item, audioBadge }),
  };
}

Page({
  data: {
    groupId: '',
    userId: '',
    displayName: '成员打卡',
    loading: true,
    error: '',
    listLoading: false,
    items: [] as MemberCheckinRow[],
    page: 1,
    hasMore: false,
    notice: '',
    subtitle: memberCheckinCopy.subtitle,
    emptyText: memberCheckinCopy.empty,
    listHint: '页页留痕',
  },

  onLoad(options: { groupId?: string; userId?: string; nickname?: string }) {
    const groupId = options.groupId || '';
    const userId = options.userId || '';
    let rawNickname = '';
    try {
      rawNickname = options.nickname ? decodeURIComponent(options.nickname) : '';
    } catch {
      rawNickname = options.nickname || '';
    }
    // 旧入口可能把 userId 当 nickname 传入，避免标题直接显示 UUID
    const looksLikeId = Boolean(userId && rawNickname && rawNickname === userId);
    const displayName = looksLikeId
      ? memberDisplayName('')
      : memberDisplayName(rawNickname, '成员打卡');
    this.setData({ groupId, userId, displayName });
    this.syncNavTitle(displayName);
  },

  syncNavTitle(name?: string) {
    const title = memberDisplayName(name || this.data.displayName, '成员打卡');
    try {
      wx.setNavigationBarTitle({ title });
    } catch {
      // ignore
    }
  },

  onShow() {
    if (this.data.groupId && this.data.userId) void this.reload();
  },

  async reload() {
    this.setData({ loading: true, error: '' });
    try {
      const group = await groupService.get(this.data.groupId);
      if (!canViewMemberCheckins(group)) {
        this.setData({
          error: memberCheckinCopy.forbidden,
          items: [],
          loading: false,
          listHint: '暂无权限',
        });
        return;
      }
      await this.resolveDisplayName();
      await this.fetchPage(1);
    } catch (error) {
      this.setData({ error: mapMemberCheckinError(error), listHint: '暂时无法加载' });
    } finally {
      this.setData({ loading: false });
    }
  },

  async resolveDisplayName() {
    const current = (this.data.displayName || '').trim();
    const needsLookup =
      !current ||
      current === '成员打卡' ||
      current === '未设置昵称' ||
      current === this.data.userId;
    if (!needsLookup || !this.data.groupId || !this.data.userId) {
      this.syncNavTitle(current);
      return;
    }
    try {
      // 成员列表无按 userId 直查时，分页扫到目标成员拿昵称
      for (let page = 1; page <= 5; page += 1) {
        const result = await groupService.members(this.data.groupId, page, { pageSize: 50 });
        const hit = (result.items || []).find((item) => item.userId === this.data.userId);
        if (hit) {
          const displayName = memberDisplayName(hit.nickname, '未设置昵称');
          this.setData({ displayName });
          this.syncNavTitle(displayName);
          return;
        }
        if (page * result.pageSize >= (result.total || 0)) break;
      }
    } catch {
      // 保留已有标题
    }
    this.syncNavTitle(current);
  },

  async more() {
    if (this.data.listLoading || !this.data.hasMore) return;
    await this.fetchPage(this.data.page + 1);
  },

  async fetchPage(page: number) {
    this.setData({ listLoading: true, error: '' });
    try {
      const result = await memberCheckinService.list(this.data.groupId, this.data.userId, {
        page,
        pageSize: 20,
      });
      const mapped = (result.items || []).map(mapRow);
      const items = page === 1 ? mapped : [...this.data.items, ...mapped];
      const total = result.total || 0;
      this.setData({
        items,
        page,
        hasMore: page * result.pageSize < total,
        notice: result.notice === '录音播放需逐项申请短期地址' ? '' : result.notice || '',
        listHint: total > 0 ? `共 ${total} 条本圈提交` : '页页留痕',
      });
    } catch (error) {
      this.setData({ error: mapMemberCheckinError(error), listHint: '暂时无法加载' });
    } finally {
      this.setData({ listLoading: false });
    }
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = (event.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    wx.navigateTo({
      url: `${ROUTES.memberCheckinDetail}?groupId=${encodeURIComponent(this.data.groupId)}&submissionId=${encodeURIComponent(id)}`,
    });
  },
});
