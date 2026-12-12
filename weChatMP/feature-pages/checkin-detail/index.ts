import {
  canDeleteCheckin,
  canEditCheckin,
  canRestoreCheckin,
  canVoidCheckin,
  checkinRecordStore,
  checkinService,
  editWindowLabel,
  mapCheckinError,
  type CheckinLocalRecord,
  type CheckinStatus,
} from '../../services/checkins';
import {
  absoluteAccessUrl,
  checkinHistoryService,
  changeTypeLabel,
  formatHistoryTime,
  hasPreciseHistoryLocation,
  historyBookLabel,
  nonAudioFiles,
  resolvePreviewUrl,
  statusLabel,
  type HistoryAudio,
  type HistoryDetail,
  type HistoryFile,
} from '../../services/checkin-history';
import { formatDurationMs } from '../../services/checkins';
import { fileService } from '../../services/files';
import { AppError } from '../../services/http';
import { ROUTES } from '../../constants/routes';
import { newIdempotencyKey } from '../../utils/idempotency';
import { openPreciseLocation } from '../../utils/location-capture';
import { authStore } from '../../stores/auth';
import { activityService } from '../../services/activities';
import { groupService } from '../../services/groups';
import {
  buildCommentThreads,
  canComposeInteraction,
  canInteractWithCheckin,
  canModerateInteractions,
  checkinInteractionService,
  interactionUiCopy,
  likeButtonLabel,
  mapInteractionError,
  resolveCommentThreadAvatars,
  resolveInteractionAvatars,
  toInteractionItemViews,
  validateInteractionContent,
  type CommentThreadView,
  type InteractionFileView,
  type InteractionItemView,
  type InteractionRecord,
} from '../../services/checkin-interactions';
import {
  avatarNameInitial,
  isRealAvatarSrc,
  resolveRemoteMediaSrc,
  resolveUserAvatarSrc,
} from '../../services/profile-media';
import { userProfileService } from '../../services/user-profile';
import {
  contentReportService,
  mapReportError,
  reportCopy,
  REPORT_REASON_OPTIONS,
  type ReportReason,
  type ReportTargetType,
} from '../../services/content-reports';
import { newUuid } from '../../utils/uuid';

const INTERACTION_PAGE_SIZE = 5;

type InteractionTab = 'comment' | 'review';
type ComposeMode = 'comment' | 'review';

interface FileView extends HistoryFile {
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

function isImageFile(file: Pick<HistoryFile, 'category' | 'mimeType'>): boolean {
  return file.category === 'IMAGE' || /^image\//i.test(file.mimeType || '');
}

function isVideoFile(file: Pick<HistoryFile, 'category' | 'mimeType'>): boolean {
  return file.category === 'VIDEO' || /^video\//i.test(file.mimeType || '');
}

function categoryLabel(file: HistoryFile): string {
  if (isImageFile(file)) return '图片';
  if (isVideoFile(file)) return '视频';
  if (file.category === 'FILE') return '文件';
  return (file.category || '文件').slice(0, 4);
}

function fileDetailHint(file: HistoryFile): string {
  if (isVideoFile(file) && file.videoDurationMs) {
    return formatDurationMs(file.videoDurationMs);
  }
  return '';
}

function toFileView(file: HistoryFile): FileView {
  return {
    ...file,
    sizeLabel: formatBytes(file.sizeBytes),
    previewUrl: '',
    categoryLabel: categoryLabel(file),
    detailHint: fileDetailHint(file),
    isImage: isImageFile(file),
    isVideo: isVideoFile(file),
  };
}

function splitMediaFiles(files: FileView[]) {
  return {
    imageFiles: files.filter((file) => file.isImage),
    otherFiles: files.filter((file) => !file.isImage),
  };
}

function patchItemFilePreview(
  item: InteractionItemView,
  fileId: string,
  previewUrl: string,
): InteractionItemView {
  const patch = (files: InteractionFileView[]) =>
    files.map((file) => (file.id === fileId ? { ...file, previewUrl } : file));
  return {
    ...item,
    imageFiles: patch(item.imageFiles || []),
    otherFiles: patch(item.otherFiles || []),
  };
}

function patchCommentThreadsPreview(
  threads: CommentThreadView[],
  fileId: string,
  previewUrl: string,
): CommentThreadView[] {
  return threads.map((thread) => {
    const root = patchItemFilePreview(thread, fileId, previewUrl);
    const replies = (thread.replies || []).map((reply) =>
      patchItemFilePreview(reply, fileId, previewUrl),
    );
    return {
      ...thread,
      ...root,
      replies,
      replyCount: thread.replyCount,
      repliesExpanded: thread.repliesExpanded,
      moreRepliesLabel: thread.moreRepliesLabel,
      visibleReplies: thread.repliesExpanded ? replies : replies.slice(0, 1),
    };
  });
}

function collectThreadImageFiles(threads: CommentThreadView[]): InteractionFileView[] {
  const out: InteractionFileView[] = [];
  threads.forEach((thread) => {
    out.push(...(thread.imageFiles || []));
    (thread.replies || []).forEach((reply) => out.push(...(reply.imageFiles || [])));
  });
  return out;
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

function toLocalRecord(detail: HistoryDetail, extras: Partial<CheckinLocalRecord> = {}): CheckinLocalRecord {
  const userId = authStore.getState().user?.id;
  const location = detail.version.location;
  return {
    id: detail.id,
    activityId: detail.activityId,
    activityTitle: extras.activityTitle,
    versionId: detail.version.id,
    status: detail.status as CheckinStatus,
    submittedAt: detail.submittedAt,
    deletedAt: detail.deletedAt,
    isOwner: detail.userId === userId,
    isActivityOwner: Boolean(extras.isActivityOwner),
    title: detail.version.title || '',
    text: detail.version.contentText || '',
    location:
      location && typeof location.latitude === 'number' && typeof location.longitude === 'number'
        ? {
            latitude: location.latitude,
            longitude: location.longitude,
            name: location.name,
            address: location.address ?? null,
            source: (location.source as 'CHOOSE_LOCATION' | 'CURRENT_LOCATION') || 'CHOOSE_LOCATION',
            accuracyMeters: location.accuracyMeters ?? null,
            capturedAt: location.capturedAt,
          }
        : null,
    fileIds: detail.version.files.map((file) => file.id),
    versions: extras.versions || checkinRecordStore.load(detail.id)?.versions || [],
    updatedAt: new Date().toISOString(),
  };
}

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    detail: null as HistoryDetail | null,
    activityTitle: '',
    statusText: '',
    submittedLabel: '',
    changeLabel: '',
    monthLabel: '',
    dayLabel: '',
    diaryTitle: '',
    contentText: '',
    bookLabel: '',
    audio: null as HistoryAudio | null,
    files: [] as FileView[],
    imageFiles: [] as FileView[],
    otherFiles: [] as FileView[],
    previewBusy: false,
    locationName: '',
    locationPrecise: false,
    canEdit: false,
    canDelete: false,
    canRestore: false,
    canVoid: false,
    editHint: '',
    record: null as CheckinLocalRecord | null,
    activityId: '',
    canInteract: false,
    canModerate: false,
    interactionEnabled: true,
    canCompose: true,
    closedHint: interactionUiCopy.closed as string,
    interactionLoading: false,
    interactionError: '',
    interactionTab: 'comment' as InteractionTab,
    likeCount: 0,
    commentCount: 0,
    reviewCount: 0,
    likedByMe: false,
    likeLabel: '赞 0',
    commentThreads: [] as CommentThreadView[],
    commentsRaw: [] as InteractionRecord[],
    commentsPage: 0,
    commentsHasMore: false,
    expandedReplyMap: {} as Record<string, boolean>,
    reviews: [] as InteractionItemView[],
    reviewsPage: 0,
    reviewsHasMore: false,
    listHasItems: false,
    replyToId: '',
    replyToLabel: '',
    interactionBusy: false,
    myAvatarSrc: '',
    myAvatarInitial: '我',
    showInteractionSheet: false,
    showComposeSheet: false,
    showComposeRecorder: false,
    composeMode: 'comment' as ComposeMode,
    composeDraft: '',
    composePlaceholder: '写一条评论（1–500 字）',
    composeBatchId: '',
    composePickImageSignal: 0,
    composePickFileSignal: 0,
    composeAttachmentIds: [] as string[],
    composeAudioIds: [] as string[],
    composeAttachmentsReady: true,
    composeAudioReady: true,
  },

  onLoad(options: { id?: string; interact?: string }) {
    const interact = String(options.interact || '').toLowerCase();
    (this as { pendingInteract?: string }).pendingInteract =
      interact === 'like' || interact === 'comment' || interact === 'review' ? interact : '';
    this.setData({ id: options.id || '' });
    void (async () => {
      await this.resolveMyAvatar();
      await this.load();
    })();
  },

  applyPendingInteract() {
    const pending = (this as { pendingInteract?: string }).pendingInteract || '';
    if (!pending || !this.data.canInteract) return;
    (this as { pendingInteract?: string }).pendingInteract = '';
    if (pending === 'like') {
      void this.toggleLike();
      return;
    }
    this.setData({
      showInteractionSheet: true,
      interactionTab: pending as InteractionTab,
      interactionError: '',
    });
    this.syncListHasItems();
    if (pending === 'comment') void this.loadComments(true);
    else void this.loadReviews(true);
  },

  async resolveMyAvatar() {
    const user = authStore.getState().user;
    let raw = (user?.avatarUrl || '').trim();
    let nickname = (user?.nickname || '').trim();
    try {
      const profile = await userProfileService.get();
      raw = (profile.avatarUrl || '').trim() || raw;
      nickname = (profile.nickname || '').trim() || nickname;
    } catch {
      // 沿用会话缓存
    }
    const src = raw ? await resolveUserAvatarSrc(raw) : '';
    this.setData({
      myAvatarSrc: isRealAvatarSrc(src) ? src : '',
      myAvatarInitial: avatarNameInitial(nickname || '我', '我'),
    });
    if (this.data.commentThreads.length) {
      void this.rebuildCommentThreadsAsync();
    }
    if (this.data.reviews.length) {
      const reviews = await resolveInteractionAvatars(this.data.reviews, this.interactionAvatarInput());
      this.setData({ reviews });
    }
  },

  interactionAvatarInput() {
    return {
      myAvatarSrc: this.data.myAvatarSrc,
      myAvatarInitial: this.data.myAvatarInitial,
      currentUserId: authStore.getState().user?.id,
    };
  },

  rebuildCommentThreads() {
    void this.rebuildCommentThreadsAsync();
  },

  async rebuildCommentThreadsAsync() {
    const userId = authStore.getState().user?.id;
    const built = buildCommentThreads(this.data.commentsRaw, {
      currentUserId: userId,
      canModerate: this.data.canModerate,
      expandedReplyMap: this.data.expandedReplyMap,
    });
    const commentThreads = await resolveCommentThreadAvatars(built, this.interactionAvatarInput());
    this.setData({ commentThreads });
    this.syncListHasItems();
    void this.fillInteractionPreviews(collectThreadImageFiles(commentThreads));
  },

  toggleReplies(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    const expandedReplyMap = {
      ...this.data.expandedReplyMap,
      [id]: !this.data.expandedReplyMap[id],
    };
    this.setData({ expandedReplyMap });
    this.rebuildCommentThreads();
  },

  onShow() {
    if (this.data.id && !this.data.loading) void this.load();
  },

  onInteractionSheetReachBottom() {
    if (!this.data.canInteract || this.data.interactionLoading || this.data.showComposeSheet) return;
    if (this.data.interactionTab === 'comment') {
      if (!this.data.commentsHasMore) return;
      void this.loadComments(false);
      return;
    }
    if (!this.data.reviewsHasMore) return;
    void this.loadReviews(false);
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少记录 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const detail = await checkinHistoryService.detail(this.data.id);
      let activityTitle = detail.activityTitle || '';
      let isActivityOwner = false;
      let canModerate = false;
      let interactionEnabled = true;
      if (!detail.personalReading) {
        try {
          const activity = await activityService.get(detail.activityId);
          activityTitle = activity.title;
          isActivityOwner = activity.ownerId === authStore.getState().user?.id;
          interactionEnabled = activity.interactionEnabled !== false;
          if (activity.groupId) {
            try {
              const group = await groupService.get(activity.groupId);
              canModerate = canModerateInteractions({
                isGroupActivity: true,
                groupRole: group.myRole,
              });
            } catch {
              canModerate = false;
            }
          } else if (isActivityOwner) {
            // 个人任务：创建者可点评通道不走群角色；点评仍仅群任务开放
            canModerate = false;
          }
        } catch {
          activityTitle = detail.activityTitle || '打卡记录';
        }
      }
      const local = toLocalRecord(detail, { activityTitle, isActivityOwner });
      checkinRecordStore.save(local);
      const files: FileView[] = nonAudioFiles(detail.version.files).map(toFileView);
      const { imageFiles, otherFiles } = splitMediaFiles(files);
      const location = detail.version.location;
      const audio = detail.version.audio || null;
      const canInteract = canInteractWithCheckin(detail.status);
      const canCompose = canComposeInteraction(interactionEnabled);
      const dateParts = splitTargetDate(detail.targetDate || detail.submittedAt || '');
      this.setData({
        detail,
        record: local,
        activityId: detail.activityId || '',
        activityTitle,
        statusText: statusLabel(detail.status),
        submittedLabel: formatHistoryTime(detail.submittedAt),
        changeLabel: changeTypeLabel(detail.version.changeType),
        monthLabel: dateParts.monthLabel,
        dayLabel: dateParts.dayLabel,
        diaryTitle: (detail.version.title || '').trim() || '打卡',
        contentText: detail.version.contentText || '（无文字）',
        bookLabel: historyBookLabel(detail.version.bookTitle),
        audio,
        files,
        imageFiles,
        otherFiles,
        locationName: location?.name || (location ? '已采集位置' : '无位置'),
        locationPrecise: hasPreciseHistoryLocation(location),
        canEdit: canEditCheckin(local),
        canDelete: canDeleteCheckin(local),
        canRestore: canRestoreCheckin(local),
        canVoid: canVoidCheckin(local),
        editHint: editWindowLabel(local),
        canInteract,
        canModerate,
        interactionEnabled,
        canCompose,
      });
      void this.fillPreviews(files);
      if (canInteract) {
        void this.loadInteractions(true);
      } else {
        (this as { pendingInteract?: string }).pendingInteract = '';
        this.setData({
          likeCount: 0,
          commentCount: 0,
          reviewCount: 0,
          likedByMe: false,
          likeLabel: '赞 0',
          commentThreads: [],
          commentsRaw: [],
          commentsPage: 0,
          commentsHasMore: false,
          reviews: [],
          reviewsPage: 0,
          reviewsHasMore: false,
          listHasItems: false,
          interactionError: '',
        });
      }
    } catch (error) {
      this.setData({
        detail: null,
        error: error instanceof AppError ? error.message : '加载详情失败',
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadInteractions(resetLists = false) {
    if (!this.data.id || !this.data.canInteract) return;
    try {
      const data = await checkinInteractionService.detail(this.data.id);
      this.setData({
        likeCount: data.likeCount || 0,
        commentCount: data.commentCount || 0,
        reviewCount: (data.reviews || []).length,
        likedByMe: Boolean(data.likedByMe),
        likeLabel: likeButtonLabel(Boolean(data.likedByMe), data.likeCount || 0),
        interactionError: '',
      });
      if (resetLists) {
        if (this.data.interactionTab === 'review') await this.loadReviews(true);
        else await this.loadComments(true);
      }
      this.applyPendingInteract();
    } catch (error) {
      this.setData({ interactionError: mapInteractionError(error) });
      this.applyPendingInteract();
    }
  },

  syncListHasItems() {
    const listHasItems =
      this.data.interactionTab === 'comment'
        ? this.data.commentThreads.length > 0
        : this.data.reviews.length > 0;
    this.setData({ listHasItems });
  },

  async loadComments(reset: boolean) {
    if (!this.data.id || !this.data.canInteract) return;
    if (this.data.interactionLoading && !reset) return;
    if (!reset && !this.data.commentsHasMore) return;
    const page = reset ? 1 : this.data.commentsPage + 1;
    this.setData({ interactionLoading: true, interactionError: reset ? '' : this.data.interactionError });
    try {
      const result = await checkinInteractionService.listComments(
        this.data.id,
        page,
        INTERACTION_PAGE_SIZE,
      );
      const userId = authStore.getState().user?.id;
      const incoming = result.items || [];
      const commentsRaw =
        page <= 1
          ? incoming
          : (() => {
              const seen = new Set(this.data.commentsRaw.map((row) => row.id));
              return this.data.commentsRaw.concat(incoming.filter((row) => !seen.has(row.id)));
            })();
      const built = buildCommentThreads(commentsRaw, {
        currentUserId: userId,
        canModerate: this.data.canModerate,
        expandedReplyMap: this.data.expandedReplyMap,
      });
      const commentThreads = await resolveCommentThreadAvatars(built, this.interactionAvatarInput());
      this.setData({
        commentsRaw,
        commentThreads,
        commentsPage: result.page || page,
        commentsHasMore: commentsRaw.length < (result.total || 0),
        commentCount: result.total || this.data.commentCount,
        interactionError: '',
      });
      this.syncListHasItems();
      void this.fillInteractionPreviews(collectThreadImageFiles(commentThreads));
    } catch (error) {
      if (reset) {
        this.setData({
          commentsRaw: [],
          commentThreads: [],
          commentsPage: 0,
          commentsHasMore: false,
          expandedReplyMap: {},
          interactionError: mapInteractionError(error),
        });
        this.syncListHasItems();
      } else {
        this.setData({ interactionError: mapInteractionError(error) });
      }
    } finally {
      this.setData({ interactionLoading: false });
    }
  },

  async loadReviews(reset: boolean) {
    if (!this.data.id || !this.data.canInteract) return;
    if (this.data.interactionLoading && !reset) return;
    if (!reset && !this.data.reviewsHasMore) return;
    const page = reset ? 1 : this.data.reviewsPage + 1;
    this.setData({ interactionLoading: true, interactionError: reset ? '' : this.data.interactionError });
    try {
      const result = await checkinInteractionService.listReviews(
        this.data.id,
        page,
        INTERACTION_PAGE_SIZE,
      );
      const userId = authStore.getState().user?.id;
      const mapped = toInteractionItemViews(result.items || [], {
        currentUserId: userId,
        canModerate: this.data.canModerate,
      });
      const resolved = await resolveInteractionAvatars(mapped, this.interactionAvatarInput());
      const reviews =
        page <= 1
          ? resolved
          : (() => {
              const seen = new Set(this.data.reviews.map((row) => row.id));
              return this.data.reviews.concat(resolved.filter((row) => !seen.has(row.id)));
            })();
      this.setData({
        reviews,
        reviewsPage: result.page || page,
        reviewsHasMore: reviews.length < (result.total || 0),
        reviewCount: result.total || this.data.reviewCount,
        interactionError: '',
      });
      this.syncListHasItems();
      void this.fillInteractionPreviews(
        reviews.flatMap((row) => row.imageFiles || []),
        'review',
      );
    } catch (error) {
      if (reset) {
        this.setData({
          reviews: [],
          reviewsPage: 0,
          reviewsHasMore: false,
          interactionError: mapInteractionError(error),
        });
        this.syncListHasItems();
      } else {
        this.setData({ interactionError: mapInteractionError(error) });
      }
    } finally {
      this.setData({ interactionLoading: false });
    }
  },

  onStatTab(event: WechatMiniprogram.TouchEvent) {
    const tab = event.currentTarget.dataset.tab as InteractionTab;
    if (!tab || !this.data.canInteract) return;
    this.setData({
      showInteractionSheet: true,
      interactionTab: tab,
      interactionError: '',
    });
    this.syncListHasItems();
    if (tab === 'comment') void this.loadComments(true);
    else void this.loadReviews(true);
  },

  closeInteractionSheet() {
    this.setData({ showInteractionSheet: false });
  },

  async openComposeSheet() {
    if (this.data.interactionTab === 'review') {
      if (!this.data.canModerate) {
        wx.showToast({ title: '仅圈主可点评', icon: 'none' });
        return;
      }
      const batchId = await newUuid();
      this.setData({
        showComposeSheet: true,
        showComposeRecorder: false,
        composeMode: 'review',
        composeDraft: '',
        composePlaceholder: '写一条点评（仅圈主，不进入打卡正文）',
        composeBatchId: batchId,
        composePickImageSignal: 0,
        composePickFileSignal: 0,
        composeAttachmentIds: [],
        composeAudioIds: [],
        composeAttachmentsReady: true,
        composeAudioReady: true,
        replyToId: '',
        replyToLabel: '',
      });
      return;
    }
    if (!this.data.canCompose) {
      this.setData({ notice: this.data.closedHint });
      return;
    }
    const batchId = await newUuid();
    this.setData({
      showComposeSheet: true,
      showComposeRecorder: false,
      composeMode: 'comment',
      composeDraft: '',
      composePlaceholder: this.data.replyToId
        ? interactionUiCopy.replyPlaceholder(this.data.replyToLabel || '该成员')
        : '写一条评论（1–500 字，可附图片/文件/录音）',
      composeBatchId: batchId,
      composePickImageSignal: 0,
      composePickFileSignal: 0,
      composeAttachmentIds: [],
      composeAudioIds: [],
      composeAttachmentsReady: true,
      composeAudioReady: true,
    });
  },

  discardComposeUploads(preserveUploaded = false) {
    const uploader = this.selectComponent('#composeUploader') as WechatMiniprogram.Component.TrivialInstance | null;
    const clearAll = (uploader as { clearAllUploads?: (preserveUploaded?: boolean) => void } | null)?.clearAllUploads;
    if (typeof clearAll === 'function') clearAll.call(uploader, preserveUploaded);

    const recorder = this.selectComponent('#composeRecorder') as WechatMiniprogram.Component.TrivialInstance | null;
    const clearRecording = (recorder as { clearRecording?: (preserveUploaded?: boolean) => void } | null)?.clearRecording;
    if (typeof clearRecording === 'function') clearRecording.call(recorder, preserveUploaded);
  },

  closeComposeSheet(preserveUploaded?: boolean) {
    this.discardComposeUploads(preserveUploaded === true);
    this.setData({
      showComposeSheet: false,
      showComposeRecorder: false,
      composeDraft: '',
      composeBatchId: '',
      composePickImageSignal: 0,
      composePickFileSignal: 0,
      composeAttachmentIds: [],
      composeAudioIds: [],
      composeAttachmentsReady: true,
      composeAudioReady: true,
      replyToId: '',
      replyToLabel: '',
    });
  },

  preventMove() {},

  noop() {},

  onComposeInput(event: WechatMiniprogram.Input) {
    this.setData({ composeDraft: event.detail.value });
  },

  composePickImage() {
    if (this.data.interactionBusy || !this.data.activityId) {
      wx.showToast({ title: '暂时无法添加图片', icon: 'none' });
      return;
    }
    this.setData({ composePickImageSignal: this.data.composePickImageSignal + 1 });
  },

  composePickFile() {
    if (this.data.interactionBusy || !this.data.activityId) {
      wx.showToast({ title: '暂时无法添加文件', icon: 'none' });
      return;
    }
    this.setData({ composePickFileSignal: this.data.composePickFileSignal + 1 });
  },

  toggleComposeRecorder() {
    if (this.data.interactionBusy || !this.data.activityId) {
      wx.showToast({ title: '暂时无法录音', icon: 'none' });
      return;
    }
    const next = !this.data.showComposeRecorder;
    if (!next) {
      const recorder = this.selectComponent('#composeRecorder') as WechatMiniprogram.Component.TrivialInstance | null;
      const clearRecording = (recorder as { clearRecording?: () => void } | null)?.clearRecording;
      if (typeof clearRecording === 'function') clearRecording.call(recorder);
    }
    this.setData({ showComposeRecorder: next });
  },

  onComposeAttachmentChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready?: boolean; uploadedFileIds?: string[] };
    this.setData({
      composeAttachmentsReady: detail.ready !== false,
      composeAttachmentIds: detail.uploadedFileIds || [],
    });
  },

  onComposeAudioChange(event: WechatMiniprogram.CustomEvent) {
    const detail = event.detail as { ready?: boolean; uploadedFileIds?: string[] };
    this.setData({
      composeAudioReady: detail.ready !== false,
      composeAudioIds: detail.uploadedFileIds || [],
    });
  },

  startReply(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.canCompose) return;
    const id = String(event.currentTarget.dataset.id || '');
    const name = String(event.currentTarget.dataset.name || '该成员');
    if (!id) return;
    // 回复不支持附件：打开前清空已选媒体
    this.discardComposeUploads();
    void (async () => {
      const batchId = await newUuid();
      this.setData({
        interactionTab: 'comment',
        replyToId: id,
        replyToLabel: name,
        showComposeSheet: true,
        showComposeRecorder: false,
        composeMode: 'comment',
        composeDraft: '',
        composePlaceholder: interactionUiCopy.replyPlaceholder(name),
        composeBatchId: batchId,
        composePickImageSignal: 0,
        composePickFileSignal: 0,
        composeAttachmentIds: [],
        composeAudioIds: [],
        composeAttachmentsReady: true,
        composeAudioReady: true,
      });
    })();
  },

  cancelReply() {
    this.setData({
      replyToId: '',
      replyToLabel: '',
      composePlaceholder: '写一条评论（1–500 字）',
    });
  },

  onReportComment(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const authorId = String(event.currentTarget.dataset.author || '');
    if (!id) return;
    if (authorId && authorId === authStore.getState().user?.id) {
      wx.showToast({ title: reportCopy.selfForbidden, icon: 'none' });
      return;
    }
    this.pickAndSubmitReport('CHECKIN_COMMENT', id);
  },

  onReportReview(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const authorId = String(event.currentTarget.dataset.author || '');
    if (!id) return;
    if (authorId && authorId === authStore.getState().user?.id) {
      wx.showToast({ title: reportCopy.selfForbidden, icon: 'none' });
      return;
    }
    this.pickAndSubmitReport('CHECKIN_REVIEW', id);
  },

  pickAndSubmitReport(targetType: ReportTargetType, targetId: string) {
    wx.showActionSheet({
      itemList: REPORT_REASON_OPTIONS.map((row) => row.label),
      success: ({ tapIndex }) => {
        const reason = REPORT_REASON_OPTIONS[tapIndex]?.value;
        if (!reason) return;
        if (reason === 'OTHER') {
          wx.showModal({
            title: '补充说明',
            editable: true,
            placeholderText: '请填写 1–200 字',
            success: ({ confirm, content }) => {
              if (!confirm) return;
              const description = String(content || '').trim();
              if (!description || Array.from(description).length > 200) {
                wx.showToast({ title: reportCopy.otherNeedDetail, icon: 'none' });
                return;
              }
              void this.submitReport(targetType, targetId, reason, description);
            },
          });
          return;
        }
        void this.submitReport(targetType, targetId, reason);
      },
    });
  },

  async submitReport(
    targetType: ReportTargetType,
    targetId: string,
    reason: ReportReason,
    description?: string,
  ) {
    this.setData({ interactionBusy: true, notice: '' });
    try {
      await contentReportService.create({ targetType, targetId, reason, description });
      wx.showToast({ title: reportCopy.success, icon: 'none' });
    } catch (error) {
      const message = mapReportError(error);
      this.setData({ notice: message });
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ interactionBusy: false });
    }
  },

  async toggleLike() {
    if (!this.data.canInteract || this.data.interactionBusy || !this.data.id) return;
    const prevLiked = this.data.likedByMe;
    const prevCount = this.data.likeCount;
    const nextLiked = !prevLiked;
    if (nextLiked && !this.data.canCompose) {
      this.setData({ notice: this.data.closedHint });
      return;
    }
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));
    this.setData({
      interactionBusy: true,
      likedByMe: nextLiked,
      likeCount: nextCount,
      likeLabel: likeButtonLabel(nextLiked, nextCount),
      notice: '',
    });
    try {
      const result = nextLiked
        ? await checkinInteractionService.like(this.data.id)
        : await checkinInteractionService.unlike(this.data.id);
      this.setData({
        likedByMe: Boolean(result.liked),
        likeCount: result.likeCount,
        likeLabel: likeButtonLabel(Boolean(result.liked), result.likeCount),
      });
    } catch (error) {
      this.setData({
        likedByMe: prevLiked,
        likeCount: prevCount,
        likeLabel: likeButtonLabel(prevLiked, prevCount),
        notice: mapInteractionError(error),
      });
    } finally {
      this.setData({ interactionBusy: false });
    }
  },

  async submitCompose() {
    if (!this.data.canInteract || this.data.interactionBusy || !this.data.id) return;
    const mode = this.data.composeMode;
    if (mode === 'review' && !this.data.canModerate) return;
    if (mode === 'comment' && !this.data.canCompose) {
      this.setData({ notice: this.data.closedHint });
      return;
    }
    if (!this.data.composeAttachmentsReady || !this.data.composeAudioReady) {
      const message = '附件仍在上传，请稍候';
      this.setData({ notice: message });
      wx.showToast({ title: message, icon: 'none' });
      return;
    }
    const replyToId = this.data.replyToId;
    // 后端：回复暂不支持附件；顶级评论/点评 fileIds 最多 9
    const fileIds = replyToId
      ? []
      : [...this.data.composeAttachmentIds, ...this.data.composeAudioIds].filter(Boolean);
    if (fileIds.length > 9) {
      const message = '附件最多 9 个';
      this.setData({ notice: message });
      wx.showToast({ title: message, icon: 'none' });
      return;
    }
    const invalid = validateInteractionContent(this.data.composeDraft, {
      hasFiles: fileIds.length > 0,
    });
    if (invalid) {
      this.setData({ notice: invalid });
      wx.showToast({ title: invalid, icon: 'none' });
      return;
    }
    this.setData({ interactionBusy: true, notice: '' });
    const draft = this.data.composeDraft;
    const extras =
      fileIds.length > 0
        ? { fileIds, batchId: this.data.composeBatchId || undefined }
        : undefined;
    try {
      if (mode === 'review') {
        const key = await newIdempotencyKey('checkin-review');
        await checkinInteractionService.createReview(this.data.id, draft.trim(), key, extras);
        this.closeComposeSheet(true);
        await this.loadInteractions(true);
        wx.showToast({ title: '已点评', icon: 'success' });
      } else {
        const key = await newIdempotencyKey(replyToId ? 'checkin-reply' : 'checkin-comment');
        if (replyToId) {
          await checkinInteractionService.createReply(this.data.id, replyToId, draft.trim(), key);
        } else {
          await checkinInteractionService.createComment(
            this.data.id,
            draft.trim(),
            key,
            undefined,
            extras,
          );
        }
        this.closeComposeSheet(true);
        await this.loadInteractions(true);
        wx.showToast({ title: replyToId ? '已回复' : '已评论', icon: 'success' });
      }
    } catch (error) {
      this.setData({ composeDraft: draft, notice: mapInteractionError(error) });
      wx.showToast({ title: mapInteractionError(error), icon: 'none' });
    } finally {
      this.setData({ interactionBusy: false });
    }
  },

  onCommentLongPress(event: WechatMiniprogram.TouchEvent) {
    if (this.data.interactionBusy) return;
    const itemId = String(event.currentTarget.dataset.id || '');
    const content = String(event.currentTarget.dataset.content || '');
    const rawCanDelete = event.currentTarget.dataset.candelete;
    const canDelete = rawCanDelete === true || rawCanDelete === 'true' || rawCanDelete === 1 || rawCanDelete === '1';
    if (!itemId) return;

    const itemList = canDelete ? ['复制', '删除评论'] : ['复制'];
    wx.showActionSheet({
      itemList,
      success: ({ tapIndex }) => {
        const action = itemList[tapIndex];
        if (action === '复制') {
          if (!content) {
            wx.showToast({ title: '没有可复制的内容', icon: 'none' });
            return;
          }
          wx.setClipboardData({
            data: content,
            success: () => wx.showToast({ title: '已复制', icon: 'success' }),
          });
          return;
        }
        if (action === '删除评论' && canDelete) {
          wx.showModal({
            title: '删除评论',
            content: this.data.canModerate ? '确认删除这条评论？' : '确认删除自己的评论？',
            success: ({ confirm }) => {
              if (confirm) void this.deleteComment(itemId);
            },
          });
        }
      },
    });
  },

  async deleteComment(itemId: string) {
    if (!this.data.id || this.data.interactionBusy) return;
    this.setData({ interactionBusy: true, notice: '' });
    try {
      await checkinInteractionService.deleteComment(this.data.id, itemId);
      await this.loadInteractions(true);
    } catch (error) {
      this.setData({ notice: mapInteractionError(error) });
    } finally {
      this.setData({ interactionBusy: false });
    }
  },

  confirmDeleteReview(event: WechatMiniprogram.TouchEvent) {
    const itemId = event.currentTarget.dataset.id as string;
    if (!itemId || !this.data.canModerate || this.data.interactionBusy) return;
    wx.showModal({
      title: '撤回点评',
      content: '确认撤回这条点评？',
      success: ({ confirm }) => {
        if (confirm) void this.deleteReview(itemId);
      },
    });
  },

  async deleteReview(itemId: string) {
    if (!this.data.id || this.data.interactionBusy) return;
    this.setData({ interactionBusy: true, notice: '' });
    try {
      await checkinInteractionService.deleteReview(this.data.id, itemId);
      await this.loadInteractions(true);
    } catch (error) {
      this.setData({ notice: mapInteractionError(error) });
    } finally {
      this.setData({ interactionBusy: false });
    }
  },

  syncMediaLists(files: FileView[]) {
    const { imageFiles, otherFiles } = splitMediaFiles(files);
    this.setData({ files, imageFiles, otherFiles });
  },

  findInteractionItem(ownerId: string): InteractionItemView | null {
    for (const thread of this.data.commentThreads) {
      if (thread.id === ownerId) return thread;
      const reply = (thread.replies || []).find((row) => row.id === ownerId);
      if (reply) return reply;
    }
    return this.data.reviews.find((row) => row.id === ownerId) || null;
  },

  findInteractionFile(fileId: string): InteractionFileView | null {
    const pools: InteractionItemView[] = [
      ...this.data.commentThreads,
      ...this.data.commentThreads.flatMap((thread) => thread.replies || []),
      ...this.data.reviews,
    ];
    for (const item of pools) {
      const hit = [...(item.imageFiles || []), ...(item.otherFiles || [])].find(
        (file) => file.id === fileId,
      );
      if (hit) return hit;
    }
    return null;
  },

  async fillInteractionPreviews(
    files: InteractionFileView[],
    scope: 'comment' | 'review' = 'comment',
  ) {
    const pending = files.filter((file) => file.isImage && !file.previewUrl);
    await Promise.all(
      pending.map(async (file) => {
        try {
          const previewUrl = await resolvePreviewUrl(file.id);
          if (!previewUrl) return;
          if (scope === 'review') {
            const reviews = this.data.reviews.map((row) =>
              patchItemFilePreview(row, file.id, previewUrl),
            );
            this.setData({ reviews });
            return;
          }
          this.setData({
            commentThreads: patchCommentThreadsPreview(
              this.data.commentThreads,
              file.id,
              previewUrl,
            ),
          });
        } catch {
          // ignore unauthorized / deleted
        }
      }),
    );
  },

  async previewInteractionFile(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const ownerId = String(event.currentTarget.dataset.owner || '');
    if (!id || this.data.previewBusy) return;
    const file = this.findInteractionFile(id);
    if (!file) return;

    if (file.isImage) {
      let current = file.previewUrl;
      if (!current) {
        try {
          current = await resolvePreviewUrl(file.id);
          this.setData({
            commentThreads: patchCommentThreadsPreview(
              this.data.commentThreads,
              file.id,
              current,
            ),
            reviews: this.data.reviews.map((row) =>
              patchItemFilePreview(row, file.id, current),
            ),
          });
        } catch (error) {
          wx.showToast({
            title: error instanceof AppError ? error.message : '无法预览图片',
            icon: 'none',
          });
          return;
        }
      }
      const owner = ownerId ? this.findInteractionItem(ownerId) : null;
      const urls = (owner?.imageFiles || [])
        .map((item) => item.previewUrl)
        .filter(Boolean);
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
      if (!url) throw new AppError('无法下载文件', 'DOWNLOAD_FAILED');
      const tempPath = await downloadTempFile(url);
      await openLocalDocument(tempPath);
    } catch (error) {
      wx.showToast({
        title: error instanceof AppError ? error.message : '暂时无法打开附件',
        icon: 'none',
      });
    } finally {
      this.setData({ previewBusy: false });
    }
  },

  async fillPreviews(files: FileView[]) {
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
          wx.showToast({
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
      wx.showToast({
        title: error instanceof AppError ? error.message : '暂时无法预览',
        icon: 'none',
      });
    } finally {
      this.setData({ previewBusy: false });
    }
  },

  openMap() {
    const location = this.data.detail?.version.location;
    if (!hasPreciseHistoryLocation(location)) return;
    openPreciseLocation(location);
  },

  goEdit() {
    if (
      (!this.data.canEdit && !this.data.canDelete && !this.data.canVoid) ||
      this.data.busy ||
      !this.data.id
    ) {
      return;
    }
    wx.navigateTo({ url: `${ROUTES.checkinEdit}?id=${encodeURIComponent(this.data.id)}` });
  },

  goVersions() {
    if (!this.data.id) return;
    wx.navigateTo({ url: `${ROUTES.checkinVersions}?id=${encodeURIComponent(this.data.id)}` });
  },

  confirmRestore() {
    if (!this.data.canRestore || this.data.busy) return;
    wx.showModal({
      title: '恢复打卡',
      content: '恢复将重新占用原业务日额度。确认恢复？',
      success: ({ confirm }) => {
        if (confirm) void this.runLifecycle('RESTORE');
      },
    });
  },

  async runLifecycle(operation: 'RESTORE') {
    if (this.data.busy || !this.data.id) return;
    this.setData({ busy: true, notice: '' });
    try {
      const key = await newIdempotencyKey(`checkin-${operation.toLowerCase()}`);
      const result = await checkinService.restore(this.data.id, undefined, key);
      checkinRecordStore.appendVersion(
        this.data.id,
        {
          operation,
          versionId: result.versionId,
          at: new Date().toISOString(),
          textPreview: this.data.record?.text,
          hasLocation: Boolean(this.data.record?.location),
          fileCount: this.data.record?.fileIds?.length || 0,
        },
        {
          status: result.status,
          versionId: result.versionId,
          deletedAt: null,
        },
      );
      wx.showToast({ title: '已恢复', icon: 'success' });
      await this.load();
    } catch (error) {
      this.setData({ notice: mapCheckinError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },
});
