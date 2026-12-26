import { ROUTES } from '../../constants/routes';
import { activityService, Activity } from '../../services/activities';
import {
  ACTIVITY_BOOK_BIND_LIMIT,
  Book,
  bookCopy,
  bookService,
  canManageActivityBooks,
  canViewActivityBooks,
  formatBookMeta,
  mapBookError,
} from '../../services/books';

interface BookRow extends Book {
  meta: string;
}

Page({
  data: {
    activityId: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    activity: {} as Activity,
    canView: false,
    canManage: false,
    readOnly: true,
    atLimit: false,
    books: [] as BookRow[],
    page: 1,
    hasMore: false,
    listLoading: false,
    emptyText: bookCopy.emptyBindings,
    limitHint: bookCopy.bindLimitHint,
  },

  onLoad(options: { activityId?: string; id?: string }) {
    this.setData({ activityId: options.activityId || options.id || '' });
  },

  onShow() {
    if (this.data.activityId) void this.load();
  },

  async load() {
    if (!this.data.activityId) {
      this.setData({ loading: false, error: '缺少活动 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const activity = await activityService.get(this.data.activityId);
      const canView = canViewActivityBooks(activity);
      const canManage = canManageActivityBooks(activity);
      this.setData({
        activity,
        canView,
        canManage,
        readOnly: !canManage,
      });
      if (!canView) {
        this.setData({ error: '当前活动不支持绑书', books: [] });
        return;
      }
      await this.fetchBooks(1);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async fetchBooks(page: number) {
    if (this.data.listLoading) return;
    this.setData({ listLoading: true });
    try {
      const result = await bookService.listActivity(this.data.activityId, page);
      const rows: BookRow[] = result.items.map((book) => ({
        ...book,
        meta: formatBookMeta(book),
      }));
      const books = page === 1 ? rows : [...this.data.books, ...rows];
      this.setData({
        books,
        page,
        hasMore: page * result.pageSize < result.total,
        atLimit: result.total >= ACTIVITY_BOOK_BIND_LIMIT,
        error: '',
      });
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ listLoading: false });
    }
  },

  more() {
    void this.fetchBooks(this.data.page + 1);
  },

  openRead(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (id) wx.navigateTo({ url: `${ROUTES.bookDetail}?id=${encodeURIComponent(id)}&activityId=${encodeURIComponent(this.data.activityId)}` });
  },

  openCreate() {
    if (!this.data.canManage || this.data.atLimit) return;
    // 新建为个人书本；内容上传不再依赖 activityId，创建后再绑定到活动。
    wx.navigateTo({
      url: `${ROUTES.bookCreate}?return=event`,
      events: {
        created: (payload: { book: Book }) => {
          void this.bindBook(payload.book.id);
        },
      },
    });
  },

  openPick() {
    if (!this.data.canManage || this.data.atLimit) return;
    const exclude = this.data.books.map((b) => b.id).join(',');
    const groupId = this.data.activity.groupId || '';
    const mode = groupId ? 'bindable' : 'myActive';
    const groupQuery = groupId ? `&groupId=${encodeURIComponent(groupId)}` : '';
    wx.navigateTo({
      url: `${ROUTES.bookSelect}?mode=${mode}${groupQuery}&exclude=${encodeURIComponent(exclude)}`,
      events: {
        select: (payload: { book: Book }) => {
          void this.bindBook(payload.book.id);
        },
      },
    });
  },

  async bindBook(bookId: string) {
    if (this.data.busy || !this.data.canManage || this.data.atLimit) return;
    this.setData({ busy: true, notice: '' });
    try {
      await bookService.bindActivity(this.data.activityId, bookId);
      wx.showToast({ title: '已绑定', icon: 'success' });
      await this.fetchBooks(1);
    } catch (error) {
      this.setData({ notice: mapBookError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  confirmUnbind(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy || !this.data.canManage) return;
    const { id, title } = event.currentTarget.dataset as { id?: string; title?: string };
    if (!id) return;
    wx.showModal({
      title: title ? `解绑《${title}》` : '解绑书本',
      content: bookCopy.unbindConfirm,
      success: ({ confirm }) => {
        if (confirm) void this.unbindBook(id);
      },
    });
  },

  async unbindBook(bookId: string) {
    if (this.data.busy || !this.data.canManage) return;
    this.setData({ busy: true, notice: '' });
    try {
      await bookService.unbindActivity(this.data.activityId, bookId);
      wx.showToast({ title: '已解绑', icon: 'success' });
      await this.fetchBooks(1);
    } catch (error) {
      this.setData({ notice: mapBookError(error) });
      void this.fetchBooks(1);
    } finally {
      this.setData({ busy: false });
    }
  },
});
