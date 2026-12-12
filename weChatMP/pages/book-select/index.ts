import { ROUTES } from '../../constants/routes';
import {
  Book,
  BookSelectSourceTab,
  bookCopy,
  bookService,
  bookSourceLabel,
  formatBookMeta,
  mapBookError,
  publicDiscoverToBook,
  publicationStatusLabel,
} from '../../services/books';
import { authStore } from '../../stores/auth';

type SelectMode = 'myActive' | 'bindable' | 'activityBound';

interface BookRow extends Book {
  meta: string;
  sourceLabel: string;
  statusLabel: string;
}

Page({
  data: {
    mode: 'myActive' as SelectMode,
    groupId: '',
    activityId: '',
    excludeIds: [] as string[],
    loading: true,
    error: '',
    books: [] as BookRow[],
    page: 1,
    hasMore: false,
    listLoading: false,
    titleQuery: '',
    emptyText: bookCopy.emptyMineSelect as string,
    allowCreate: true,
    showSourceTabs: true,
    sourceTab: 'MINE' as BookSelectSourceTab,
    tabMine: bookCopy.tabMine,
    tabCatalog: bookCopy.tabCatalog,
    tabPublic: bookCopy.tabPublic,
  },

  onLoad(options: { mode?: string; groupId?: string; activityId?: string; exclude?: string }) {
    const mode: SelectMode =
      options.mode === 'bindable'
        ? 'bindable'
        : options.mode === 'activityBound'
          ? 'activityBound'
          : 'myActive';
    const excludeIds = (options.exclude || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    const showSourceTabs = mode !== 'activityBound';
    this.setData({
      mode,
      groupId: options.groupId || '',
      activityId: options.activityId || '',
      excludeIds,
      allowCreate: mode !== 'activityBound',
      showSourceTabs,
      sourceTab: 'MINE',
      emptyText:
        mode === 'activityBound'
          ? '活动尚未绑定可用书本，请联系发起人绑定后再选。'
          : bookCopy.emptyMineSelect,
    });
    void this.fetch(1);
  },

  onTitle(event: WechatMiniprogram.Input) {
    this.setData({ titleQuery: event.detail.value });
  },

  search() {
    void this.fetch(1);
  },

  switchSourceTab(event: WechatMiniprogram.TouchEvent) {
    if (!this.data.showSourceTabs) return;
    const tab = event.currentTarget.dataset.tab as BookSelectSourceTab;
    if (tab !== 'MINE' && tab !== 'CATALOG' && tab !== 'PUBLIC') return;
    if (tab === this.data.sourceTab) return;
    const emptyText =
      tab === 'CATALOG'
        ? bookCopy.emptyCatalog
        : tab === 'PUBLIC'
          ? bookCopy.emptyPublic
          : bookCopy.emptyMineSelect;
    this.setData({
      sourceTab: tab,
      emptyText,
      allowCreate: this.data.mode !== 'activityBound' && tab === 'MINE',
      books: [],
      page: 1,
      hasMore: false,
    });
    void this.fetch(1);
  },

  openCreate() {
    if (!this.data.allowCreate) return;
    // 选书页新建始终为个人书；圈子归属书请从圈子书架「新建」进入。
    wx.navigateTo({
      url: `${ROUTES.bookCreate}?return=event`,
      events: {
        created: (payload: { book: Book }) => {
          this.emitSelect(payload.book);
        },
      },
    });
  },

  toRow(book: Book, currentUserId: string): BookRow {
    return {
      ...book,
      sourceLabel: bookSourceLabel(book, {
        currentUserId,
        createdByUserId: book.createdByUserId,
      }),
      statusLabel: publicationStatusLabel(book),
      meta: formatBookMeta(book, {
        includeSource: true,
        currentUserId,
        createdByUserId: book.createdByUserId,
      }),
    };
  },

  async fetchMine(page: number): Promise<{ rows: BookRow[]; total: number; pageSize: number }> {
    const exclude = new Set(this.data.excludeIds);
    const currentUserId = authStore.getState().user?.id || '';
    const title = this.data.titleQuery.trim().toLowerCase();

    if (this.data.mode === 'activityBound') {
      if (!this.data.activityId) throw new Error('缺少活动 ID');
      const result = await bookService.listActivity(this.data.activityId, page, 50);
      const items = result.items.filter((book) => {
        if (book.status !== 'ACTIVE' || exclude.has(book.id)) return false;
        if (!title) return true;
        return book.title.toLowerCase().includes(title);
      });
      return {
        rows: items.map((book) => this.toRow(book, currentUserId)),
        total: result.total,
        pageSize: result.pageSize,
      };
    }

    if (this.data.mode === 'myActive') {
      const result = await bookService.listMine(page, 50, this.data.titleQuery || undefined);
      const items = result.items.filter((book) => book.status === 'ACTIVE' && !exclude.has(book.id));
      return {
        rows: items.map((book) => this.toRow(book, currentUserId)),
        total: result.total,
        pageSize: result.pageSize,
      };
    }

    // bindable：本人 ACTIVE + 圈子书架 ACTIVE
    const mine = await bookService.listMine(1, 50, this.data.titleQuery || undefined);
    const mineActive = mine.items.filter((book) => book.status === 'ACTIVE' && !exclude.has(book.id));
    let shelf: Book[] = [];
    if (this.data.groupId) {
      const groupPage = await bookService.listGroup(this.data.groupId, 1, 50);
      shelf = groupPage.items.filter((book) => book.status === 'ACTIVE' && !exclude.has(book.id));
    }
    const byId = new Map<string, Book>();
    for (const book of [...mineActive, ...shelf]) byId.set(book.id, book);
    const items = Array.from(byId.values());
    return {
      rows: items.map((book) => this.toRow(book, currentUserId)),
      total: items.length,
      pageSize: items.length || 20,
    };
  },

  async fetchDiscover(
    page: number,
    sourceFilter: 'CATALOG' | 'USER_CREATED',
  ): Promise<{ rows: BookRow[]; total: number; pageSize: number; hasMore: boolean }> {
    const exclude = new Set(this.data.excludeIds);
    const currentUserId = authStore.getState().user?.id || '';
    // 公开目录无 source 过滤参数：按页拉取后客户端过滤；连续跳过空页直至凑够一页或无更多。
    const pageSize = 20;
    const collected: Book[] = [];
    let apiPage = page;
    let apiTotal = 0;
    let apiPageSize = pageSize;
    let scanned = 0;
    const maxScanPages = 5;

    while (collected.length < pageSize && scanned < maxScanPages) {
      const result = await bookService.listPublicDiscover(
        apiPage,
        pageSize,
        this.data.titleQuery || undefined,
      );
      apiTotal = result.total;
      apiPageSize = result.pageSize;
      scanned += 1;
      for (const item of result.items) {
        if (item.source !== sourceFilter) continue;
        if (exclude.has(item.id)) continue;
        collected.push(publicDiscoverToBook(item));
        if (collected.length >= pageSize) break;
      }
      if (apiPage * result.pageSize >= result.total) break;
      if (collected.length >= pageSize) break;
      apiPage += 1;
    }

    const hasMore = apiPage * apiPageSize < apiTotal;
    return {
      rows: collected.map((book) => this.toRow(book, currentUserId)),
      total: apiTotal,
      pageSize,
      hasMore,
    };
  },

  async fetch(page: number) {
    if (this.data.listLoading) return;
    this.setData({ listLoading: true, loading: page === 1, error: '' });
    try {
      let rows: BookRow[] = [];
      let hasMore = false;

      if (this.data.mode === 'activityBound' || this.data.sourceTab === 'MINE') {
        const result = await this.fetchMine(page);
        rows = result.rows;
        hasMore =
          this.data.mode === 'myActive' && this.data.sourceTab === 'MINE'
            ? page * result.pageSize < result.total
            : false;
        this.setData({
          books:
            page === 1 || this.data.mode === 'bindable' || this.data.mode === 'activityBound'
              ? rows
              : [...this.data.books, ...rows],
          page,
          hasMore,
        });
      } else {
        const sourceFilter = this.data.sourceTab === 'CATALOG' ? 'CATALOG' : 'USER_CREATED';
        const result = await this.fetchDiscover(page, sourceFilter);
        rows = result.rows;
        this.setData({
          books: page === 1 ? rows : [...this.data.books, ...rows],
          page,
          hasMore: result.hasMore,
        });
      }
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ listLoading: false, loading: false });
    }
  },

  more() {
    void this.fetch(this.data.page + 1);
  },

  onPick(event: WechatMiniprogram.TouchEvent) {
    const { id } = event.currentTarget.dataset as { id?: string };
    const book = this.data.books.find((item) => item.id === id);
    if (!book) return;
    this.emitSelect(book);
  },

  emitSelect(book: Book) {
    try {
      const channel = this.getOpenerEventChannel();
      channel?.emit?.('select', { book });
    } catch (_error) {
      // opener may be gone
    }
    wx.navigateBack();
  },
});
