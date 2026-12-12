import { ROUTES } from '../../constants/routes';
import {
  Book,
  bookCopy,
  bookService,
  canAddGroupBook,
  canRemoveGroupBook,
  canViewGroupBookshelf,
  formatBookMeta,
  mapBookError,
} from '../../services/books';
import { groupService, Group } from '../../services/groups';
import { authStore } from '../../stores/auth';

interface BookRow extends Book {
  meta: string;
  canRemove: boolean;
}

Page({
  data: {
    groupId: '',
    loading: true,
    error: '',
    notice: '',
    busy: false,
    group: {} as Group,
    canView: false,
    canAdd: false,
    books: [] as BookRow[],
    page: 1,
    hasMore: false,
    listLoading: false,
    emptyText: bookCopy.emptyShelf,
  },

  onLoad(options: { groupId?: string; id?: string }) {
    this.setData({ groupId: options.groupId || options.id || '' });
  },

  onShow() {
    if (this.data.groupId) void this.load();
  },

  async load() {
    if (!this.data.groupId) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '', notice: '' });
    try {
      const group = await groupService.get(this.data.groupId);
      const canView = canViewGroupBookshelf(group);
      const canAdd = canAddGroupBook(group);
      this.setData({ group, canView, canAdd });
      if (!canView) {
        this.setData({ error: '仅圈成员可查看书架', books: [] });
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
      const result = await bookService.listGroup(this.data.groupId, page);
      const userId = authStore.getState().user?.id || '';
      const rows: BookRow[] = result.items.map((book) => ({
        ...book,
        meta: formatBookMeta(book),
        canRemove: canRemoveGroupBook(this.data.group, book, userId),
      }));
      this.setData({
        books: page === 1 ? rows : [...this.data.books, ...rows],
        page,
        hasMore: page * result.pageSize < result.total,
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
    if (id) wx.navigateTo({ url: `${ROUTES.bookDetail}?id=${encodeURIComponent(id)}` });
  },

  openCreate() {
    if (!this.data.canAdd) return;
    wx.navigateTo({
      url: `${ROUTES.bookCreate}?return=event&groupId=${encodeURIComponent(this.data.groupId)}`,
      events: {
        created: (payload: { book: Book; autoShelved?: boolean }) => {
          void this.afterCreated(payload);
        },
      },
    });
  },

  openPick() {
    if (!this.data.canAdd) return;
    const exclude = this.data.books.map((b) => b.id).join(',');
    // myActive + 来源 Tab：可选本人书 / 系统书 / 已审公开书加入书架
    wx.navigateTo({
      url: `${ROUTES.bookSelect}?mode=myActive&exclude=${encodeURIComponent(exclude)}`,
      events: {
        select: (payload: { book: Book }) => {
          void this.addBook(payload.book.id);
        },
      },
    });
  },

  async afterCreated(payload: { book: Book; autoShelved?: boolean }) {
    // createInGroup 已自动上架；仅刷新列表，勿再 POST /groups/:id/books。
    if (payload.autoShelved || payload.book.groupId === this.data.groupId) {
      wx.showToast({ title: bookCopy.createInGroupSuccess, icon: 'success' });
      await this.fetchBooks(1);
      return;
    }
    await this.addBook(payload.book.id, true);
  },

  async addBook(bookId: string, fromCreate = false) {
    if (this.data.busy || !this.data.canAdd) return;
    this.setData({ busy: true, notice: '' });
    try {
      await bookService.addToGroup(this.data.groupId, bookId);
      wx.showToast({
        title: fromCreate ? bookCopy.createSuccess : '已加入书架',
        icon: 'success',
      });
      await this.fetchBooks(1);
    } catch (error) {
      this.setData({ notice: mapBookError(error) });
    } finally {
      this.setData({ busy: false });
    }
  },

  confirmRemove(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const { id, title } = event.currentTarget.dataset as { id?: string; title?: string };
    if (!id) return;
    wx.showModal({
      title: '移出书架',
      content: `确定将《${title || '这本书'}》移出圈子书架？`,
      success: ({ confirm }) => {
        if (confirm) void this.removeBook(id);
      },
    });
  },

  async removeBook(bookId: string) {
    if (this.data.busy) return;
    this.setData({ busy: true, notice: '' });
    try {
      await bookService.removeFromGroup(this.data.groupId, bookId);
      wx.showToast({ title: '已移出', icon: 'success' });
      await this.fetchBooks(1);
    } catch (error) {
      this.setData({ notice: mapBookError(error) });
      void this.fetchBooks(1);
    } finally {
      this.setData({ busy: false });
    }
  },
});
