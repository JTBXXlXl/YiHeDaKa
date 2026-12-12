import {
  checkinHistoryService,
  changeTypeLabel,
  formatHistoryTime,
  hasPreciseHistoryLocation,
  historyAudioBadge,
  historyBookLabel,
  historyDiaryTitle,
  nonAudioFiles,
  type HistoryAudio,
  type HistoryVersion,
} from '../../services/checkin-history';
import { AppError } from '../../services/http';
import { openPreciseLocation } from '../../utils/location-capture';

interface VersionView extends HistoryVersion {
  changeLabel: string;
  timeLabel: string;
  fileCount: number;
  locationLabel: string;
  precise: boolean;
  bookLabel: string;
  audioBadge: string;
  diaryTitle: string;
  audio: HistoryAudio | null;
  displayFiles: HistoryVersion['files'];
}

Page({
  data: {
    id: '',
    loading: true,
    loadingMore: false,
    error: '',
    notice: '',
    versions: [] as VersionView[],
    page: 1,
    total: 0,
    hasMore: false,
    selected: null as VersionView | null,
  },

  onLoad(options: { id?: string }) {
    this.setData({ id: options.id || '' });
    void this.load(true);
  },

  mapItem(item: HistoryVersion): VersionView {
    const displayFiles = nonAudioFiles(item.files);
    return {
      ...item,
      changeLabel: changeTypeLabel(item.changeType),
      timeLabel: formatHistoryTime(item.createdAt),
      fileCount: displayFiles.length,
      locationLabel: item.location?.name || (item.location ? '已采集位置' : '无位置'),
      precise: hasPreciseHistoryLocation(item.location),
      bookLabel: historyBookLabel(item.bookTitle),
      audioBadge: historyAudioBadge(item.audio),
      diaryTitle: historyDiaryTitle(item.title),
      audio: item.audio || null,
      displayFiles,
    };
  },

  async load(reset: boolean) {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少记录 ID' });
      return;
    }
    const page = reset ? 1 : this.data.page + 1;
    if (reset) this.setData({ loading: true, error: '', notice: '' });
    else this.setData({ loadingMore: true });
    try {
      const result = await checkinHistoryService.versions(this.data.id, page, 20);
      const mapped = result.items.map((item) => this.mapItem(item));
      const versions = reset ? mapped : this.data.versions.concat(mapped);
      this.setData({
        versions,
        page: result.page,
        total: result.total,
        hasMore: result.page * result.pageSize < result.total,
        selected: reset ? mapped[0] || null : this.data.selected,
      });
    } catch (error) {
      this.setData({
        error: error instanceof AppError ? error.message : '加载版本失败',
      });
    } finally {
      this.setData({ loading: false, loadingMore: false });
    }
  },

  reload() {
    void this.load(true);
  },

  loadMore() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    void this.load(false);
  },

  async openVersion(event: WechatMiniprogram.TouchEvent) {
    const versionNo = Number(event.currentTarget.dataset.no);
    if (!versionNo || !this.data.id) return;
    try {
      const version = await checkinHistoryService.version(this.data.id, versionNo);
      this.setData({ selected: this.mapItem(version), notice: '' });
    } catch (error) {
      this.setData({
        notice: error instanceof AppError ? error.message : '加载该版本失败',
      });
    }
  },

  openMap() {
    const location = this.data.selected?.location;
    if (!hasPreciseHistoryLocation(location)) return;
    openPreciseLocation(location);
  },
});
