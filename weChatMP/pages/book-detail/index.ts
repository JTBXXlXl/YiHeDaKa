import { ROUTES } from '../../constants/routes';
import {
  Book,
  bookCopy,
  bookService,
  bookSourceLabel,
  canArchiveBook,
  canRequestPublication,
  canWithdrawPublication,
  downloadBookCover,
  isSystemDocumentContent,
  readerCopy,
  resolveBookContentUrl,
  mapBookError,
  publicationStatusLabel,
} from '../../services/books';
import { authStore } from '../../stores/auth';
import { activityService, type Activity } from '../../services/activities';

function formatDateTime(value?: string | Date | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mm = `${date.getMinutes()}`.padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function formatLastRead(value?: string | null): string {
  if (!value) return '尚未阅读';
  const label = formatDateTime(value);
  return label || '尚未阅读';
}

Page({
  data: {
    bookId: '',
    loading: true,
    error: '',
    busy: false,
    coverLocalPath: '',
    title: '',
    author: '',
    isbn: '',
    sourceLabel: '',
    statusLabel: '',
    publicationLabel: '',
    createdLabel: '',
    lastReadLabel: '',
    hasContentText: false,
    contentText: '',
    hasContentFile: false,
    contentFileHint: '',
    readingImage: '',
    readingFile: false,
    readingSystemDoc: false,
    readingEmptyHint: readerCopy.emptyContent,
    activityId: '',
    canStartReading: false,
    groupHint: '',
    canRequestPublish: false,
    canWithdrawPublish: false,
    canArchive: false,
    canManage: false,
    showManageMenu: false,
  },

  onLoad(options: { id?: string; bookId?: string; activityId?: string }) {
    const bookId = options.id || options.bookId || '';
    this.setData({ bookId, activityId: options.activityId || '' });
  },

  onShow() {
    if (!this.data.bookId) {
      this.setData({ loading: false, error: '缺少书本 ID' });
      return;
    }
    void this.load();
  },

  reload() {
    void this.load();
  },

  async load() {
    const bookId = this.data.bookId;
    if (!bookId) return;
    this.setData({ loading: true, error: '' });
    try {
      const book = await bookService.read(bookId);
      this.applyBook(book);
      const needsOpenDoc = Boolean(
        book.contentFile && !book.contentFile.mimeType.startsWith('image/'),
      );
      this.setData({
        readingFile: needsOpenDoc,
        readingSystemDoc: needsOpenDoc && isSystemDocumentContent(book.contentFile),
        readingImage: '',
      });
      if (book.contentFile?.mimeType.startsWith('image/')) {
        const access = await bookService.contentAccess(bookId);
        this.setData({ readingImage: resolveBookContentUrl(access.url) });
      }
      void this.hydrateCover(book);
      if (!this.data.activityId) void this.loadReadingActivities(book);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  onOpenSystemDocument() {
    void this.openContentFile();
  },

  openReader() {
    wx.navigateTo({ url: `${ROUTES.bookReader}?bookId=${encodeURIComponent(this.data.bookId)}&activityId=${encodeURIComponent(this.data.activityId)}` });
  },

  async openContentFile() {
    try {
      const access = await bookService.contentAccess(this.data.bookId);
      wx.downloadFile({
        url: resolveBookContentUrl(access.url),
        success: ({ statusCode, tempFilePath }) => {
          if (statusCode !== 200) {
            wx.showToast({ title: '正文下载失败', icon: 'none' });
            return;
          }
          if (access.mimeType === 'text/plain') {
            wx.getFileSystemManager().readFile({
              filePath: tempFilePath,
              encoding: 'utf8',
              success: ({ data }) =>
                this.setData({
                  contentText: String(data),
                  hasContentText: true,
                  hasContentFile: false,
                  readingFile: false,
                  readingSystemDoc: false,
                }),
              fail: () => wx.showToast({ title: 'TXT 读取失败', icon: 'none' }),
            });
            return;
          }
          wx.openDocument({
            filePath: tempFilePath,
            showMenu: false,
            fail: () => wx.showToast({ title: '无法打开该文件', icon: 'none' }),
          });
        },
        fail: () => wx.showToast({ title: '正文下载失败', icon: 'none' }),
      });
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    }
  },

  startReadingCheckin() {
    if (!this.data.activityId) { void this.chooseReadingActivity(); return; }
    wx.navigateTo({ url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(this.data.activityId)}&bookId=${encodeURIComponent(this.data.bookId)}` });
  },

  readingActivities: [] as Activity[],

  async loadReadingActivities(book: Book) {
    try {
      const result = await activityService.list(1, 'PUBLISHED', 50);
      if (this.data.bookId !== book.id) return;
      const candidates = result.items.filter((activity) =>
        activity.type === 'CHECKIN' && !activity.groupId && activity.capabilities?.canSubmit);
      const details = await Promise.all(candidates.map((activity) => activityService.get(activity.id)));
      if (this.data.bookId !== book.id) return;
      this.readingActivities = details.filter((activity) => Boolean(activity.rules?.contentRule.audio?.enabled));
      this.setData({ canStartReading: this.readingActivities.length > 0 });
    } catch { this.setData({ canStartReading: false }); }
  },

  async chooseReadingActivity() {
    const activities = this.readingActivities;
    if (!activities.length) return;
    wx.showActionSheet({ itemList: activities.map((activity) => activity.title),
      success: ({ tapIndex }) => {
        const activity = activities[tapIndex];
        if (!activity) return;
        wx.navigateTo({ url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(activity.id)}&bookId=${encodeURIComponent(this.data.bookId)}` });
      } });
  },

  applyBook(book: Book) {
    const userId = authStore.getState().user?.id || '';
    const contentText = (book.contentText || '').trim();
    const hasContentFile = Boolean((book.contentFileId || '').trim());
    this.setData({
      title: book.title || '',
      author: (book.author || '').trim(),
      isbn: (book.isbn || '').trim(),
      sourceLabel: bookSourceLabel(book, {
        currentUserId: userId,
        createdByUserId: book.createdByUserId,
      }),
      statusLabel: book.status === 'ARCHIVED' ? '已归档' : '可使用',
      publicationLabel: publicationStatusLabel(book),
      createdLabel: formatDateTime(book.createdAt),
      lastReadLabel: formatLastRead(book.lastReadAt),
      hasContentText: Boolean(contentText),
      contentText,
      hasContentFile,
      contentFileHint: hasContentFile ? '已上传内容文件' : '',
      groupHint: book.groupId ? '圈子归属书本' : '',
      canRequestPublish: canRequestPublication(book, userId),
      canWithdrawPublish: canWithdrawPublication(book, userId),
      canArchive: canArchiveBook(book, userId),
      canManage:
        canRequestPublication(book, userId) ||
        canWithdrawPublication(book, userId) ||
        canArchiveBook(book, userId),
      showManageMenu: false,
    });
  },

  toggleManageMenu() {
    if (!this.data.canManage || this.data.busy) return;
    this.setData({ showManageMenu: !this.data.showManageMenu });
  },

  closeManageMenu() {
    if (this.data.showManageMenu) this.setData({ showManageMenu: false });
  },

  noop() {},

  async hydrateCover(book: Book) {
    if (!book.coverUrl) {
      this.setData({ coverLocalPath: '' });
      return;
    }
    try {
      const coverLocalPath = await downloadBookCover(book.coverUrl);
      if (this.data.bookId !== book.id) return;
      this.setData({ coverLocalPath });
    } catch (_error) {
      this.setData({ coverLocalPath: '' });
    }
  },

  confirmPublish() {
    if (this.data.busy || !this.data.canRequestPublish) return;
    this.closeManageMenu();
    wx.showModal({
      title: this.data.title ? `发布《${this.data.title}》` : '发布',
      content: bookCopy.requestPublishConfirm,
      success: ({ confirm }) => {
        if (confirm) void this.requestPublish();
      },
    });
  },

  async requestPublish() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const book = await bookService.requestPublication(this.data.bookId);
      wx.showToast({ title: bookCopy.requestPublishSuccess, icon: 'success' });
      this.applyBook(book);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  confirmWithdraw() {
    if (this.data.busy || !this.data.canWithdrawPublish) return;
    this.closeManageMenu();
    wx.showModal({
      title: this.data.title ? `撤回《${this.data.title}》` : '撤回公开',
      content: bookCopy.withdrawPublishConfirm,
      success: ({ confirm }) => {
        if (confirm) void this.withdrawPublish();
      },
    });
  },

  async withdrawPublish() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const book = await bookService.withdrawPublication(this.data.bookId);
      wx.showToast({ title: bookCopy.withdrawPublishSuccess, icon: 'success' });
      this.applyBook(book);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  confirmArchive() {
    if (this.data.busy || !this.data.canArchive) return;
    this.closeManageMenu();
    wx.showModal({
      title: '归档书本',
      content: `《${this.data.title || '这本书'}》${bookCopy.archiveConfirm}`,
      success: ({ confirm }) => {
        if (confirm) void this.archiveBook();
      },
    });
  },

  async archiveBook() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const book = await bookService.archive(this.data.bookId);
      wx.showToast({ title: bookCopy.archiveSuccess, icon: 'success' });
      this.applyBook(book);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  goBookCheckins() {
    if (!this.data.bookId) return;
    wx.navigateTo({
      url: `${ROUTES.bookCheckins}?bookId=${encodeURIComponent(this.data.bookId)}&title=${encodeURIComponent(this.data.title || '')}`,
    });
  },

  goMyBooks() {
    wx.navigateBack({
      fail: () => {
        wx.redirectTo({ url: ROUTES.myBooks });
      },
    });
  },
});
