import { showToast } from '../../utils/ui-overlay';
import {
  absoluteAccessUrl,
  formatHistoryTime,
  resolvePreviewUrl,
  statusLabel,
} from '../../services/checkin-history';
import { fileService } from '../../services/files';
import { groupService } from '../../services/groups';
import {
  canViewMemberCheckins,
  filterMemberDetailFiles,
  mapMemberCheckinError,
  memberCheckinCopy,
  memberCheckinService,
  normalizeMemberAudios,
  type MemberAudioItem,
  type MemberCheckinDetail,
} from '../../services/group-member-checkins';
import { AppError } from '../../services/http';
import { resolveRemoteMediaSrc } from '../../services/profile-media';

interface MemberFileView {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  status: string;
  sizeLabel: string;
  previewUrl: string;
  categoryLabel: string;
  detailHint: string;
  isImage: boolean;
  isVideo: boolean;
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageFile(file: Pick<MemberFileView, 'category' | 'mimeType'>): boolean {
  return String(file.category || '').toUpperCase() === 'IMAGE' || /^image\//i.test(file.mimeType || '');
}

function isVideoFile(file: Pick<MemberFileView, 'category' | 'mimeType'>): boolean {
  return String(file.category || '').toUpperCase() === 'VIDEO' || /^video\//i.test(file.mimeType || '');
}

function categoryLabelOf(file: Pick<MemberFileView, 'category' | 'mimeType'>): string {
  if (isImageFile(file)) return '图片';
  if (isVideoFile(file)) return '视频';
  if (String(file.category || '').toUpperCase() === 'FILE') return '文件';
  return (file.category || '文件').slice(0, 4);
}

function toFileView(file: MemberCheckinDetail['files'][number]): MemberFileView {
  const view = {
    ...file,
    sizeLabel: formatBytes(file.sizeBytes || 0),
    previewUrl: '',
    categoryLabel: '',
    detailHint: '',
    isImage: false,
    isVideo: false,
  };
  view.isImage = isImageFile(view);
  view.isVideo = isVideoFile(view);
  view.categoryLabel = categoryLabelOf(view);
  return view;
}

function splitMediaFiles(files: MemberFileView[]) {
  return {
    imageFiles: files.filter((file) => file.isImage),
    otherFiles: files.filter((file) => !file.isImage),
  };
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

/** 隐藏对用户无意义的技术提示，保留可读说明。 */
function softNotice(raw: string | null | undefined): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/短期地址|access|PREVIEW|逐项申请/i.test(text)) return '';
  return text;
}

function downloadTempFile(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url,
      success: (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new AppError('下载失败', 'DOWNLOAD_FAILED'));
          return;
        }
        resolve(res.tempFilePath);
      },
      fail: (err) => reject(err),
    });
  });
}

function openLocalDocument(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.openDocument({
      filePath,
      showMenu: true,
      success: () => resolve(),
      fail: (err) => reject(err),
    });
  });
}

Page({
  data: {
    groupId: '',
    submissionId: '',
    loading: true,
    error: '',
    detail: null as MemberCheckinDetail | null,
    files: [] as MemberFileView[],
    imageFiles: [] as MemberFileView[],
    otherFiles: [] as MemberFileView[],
    audios: [] as MemberAudioItem[],
    notice: '',
    noAudio: memberCheckinCopy.noAudio,
    statusText: '',
    submittedLabel: '',
    contentText: '',
    bookLabel: '',
    monthLabel: '',
    dayLabel: '',
    previewBusy: false,
  },

  onLoad(options: { groupId?: string; submissionId?: string }) {
    this.setData({
      groupId: options.groupId || '',
      submissionId: options.submissionId || '',
    });
  },

  onShow() {
    if (this.data.groupId && this.data.submissionId) void this.reload();
  },

  syncMediaLists(files: MemberFileView[]) {
    const { imageFiles, otherFiles } = splitMediaFiles(files);
    this.setData({ files, imageFiles, otherFiles });
  },

  async fillPreviews(files: MemberFileView[]) {
    await Promise.all(
      files.map(async (file) => {
        try {
          if (file.isImage) {
            const previewUrl = await resolvePreviewUrl(file.id);
            const next = this.data.files.map((item) =>
              item.id === file.id ? { ...item, previewUrl } : item,
            );
            this.syncMediaLists(next);
            return;
          }
          if (file.isVideo) {
            const cover = await fileService.coverAccess(file.id);
            const previewUrl = await resolveRemoteMediaSrc(cover.url || '');
            if (!previewUrl) return;
            const next = this.data.files.map((item) =>
              item.id === file.id ? { ...item, previewUrl } : item,
            );
            this.syncMediaLists(next);
          }
        } catch {
          // ignore unauthorized / deleted / no cover
        }
      }),
    );
  },

  async reload() {
    if (!this.data.groupId || !this.data.submissionId) {
      this.setData({ loading: false, error: '缺少参数' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const group = await groupService.get(this.data.groupId);
      if (!canViewMemberCheckins(group)) {
        this.setData({
          error: memberCheckinCopy.forbidden,
          detail: null,
          files: [],
          imageFiles: [],
          otherFiles: [],
          audios: [],
          loading: false,
        });
        return;
      }
      const detail = await memberCheckinService.detail(this.data.groupId, this.data.submissionId);
      const audios = normalizeMemberAudios(detail.audios);
      const files = filterMemberDetailFiles(detail.files || []).map(toFileView);
      const { imageFiles, otherFiles } = splitMediaFiles(files);
      const dateParts = splitTargetDate(detail.targetDate);
      const bookTitle = (detail.bookTitle || '').trim();
      this.setData({
        detail: {
          ...detail,
          audios,
          audioAvailable: audios.length > 0,
        },
        files,
        imageFiles,
        otherFiles,
        audios,
        notice: softNotice(detail.notice),
        statusText: statusLabel(detail.status),
        submittedLabel: formatHistoryTime(detail.submittedAt),
        contentText: (detail.contentText || '').trim() || '（无文字）',
        bookLabel: bookTitle ? `《${bookTitle}》` : '',
        monthLabel: dateParts.monthLabel,
        dayLabel: dateParts.dayLabel,
      });
      void this.fillPreviews(files);
    } catch (error) {
      this.setData({
        error: mapMemberCheckinError(error),
        detail: null,
        files: [],
        imageFiles: [],
        otherFiles: [],
        audios: [],
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async previewFile(event: WechatMiniprogram.TouchEvent) {
    const id = event.currentTarget.dataset.id as string;
    const file = this.data.files.find((item) => item.id === id);
    if (!file || this.data.previewBusy) return;

    if (file.isImage) {
      let current = file.previewUrl;
      if (!current) {
        try {
          current = await resolvePreviewUrl(file.id);
          const next = this.data.files.map((item) =>
            item.id === file.id ? { ...item, previewUrl: current } : item,
          );
          this.syncMediaLists(next);
        } catch (error) {
          showToast({
            title: error instanceof AppError ? error.message : '无法预览图片',
            icon: 'none',
          });
          return;
        }
      }
      const urls = this.data.imageFiles.map((item) => item.previewUrl).filter(Boolean);
      wx.previewImage({ urls: urls.length ? urls : [current], current });
      return;
    }

    this.setData({ previewBusy: true });
    try {
      if (file.isVideo) {
        const access = await fileService.access(file.id, 'PREVIEW');
        const url = absoluteAccessUrl(access.url || '');
        if (!url) throw new AppError('无法预览视频', 'PREVIEW_FAILED');
        await new Promise<void>((resolve, reject) => {
          wx.previewMedia({
            sources: [{ url, type: 'video' }],
            success: () => resolve(),
            fail: (err) => reject(err),
          });
        });
        return;
      }

      const access = await fileService.access(file.id, 'DOWNLOAD');
      const url = absoluteAccessUrl(access.url || '');
      if (!url) throw new AppError('无法打开文件', 'DOWNLOAD_FAILED');
      const tempPath = await downloadTempFile(url);
      await openLocalDocument(tempPath);
    } catch (error) {
      showToast({
        title: error instanceof AppError ? error.message : '无法打开附件',
        icon: 'none',
      });
    } finally {
      this.setData({ previewBusy: false });
    }
  },
});
