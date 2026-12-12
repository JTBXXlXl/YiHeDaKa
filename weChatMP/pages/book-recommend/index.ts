import { ROUTES } from '../../constants/routes';
import {
  bookSourceLabel,
  downloadBookCover,
  listRecommendedBooks,
  mapBookError,
  type Book,
} from '../../services/books';

interface RecommendRow extends Book {
  coverLocalPath: string;
  sourceLabel: string;
}

Page({
  data: {
    titleQuery: '',
    books: [] as RecommendRow[],
    page: 1,
    hasMore: false,
    loading: true,
    listLoading: false,
    error: '',
    emptyText: '暂无推荐书籍',
  },

  onShow() {
    void this.fetch(1);
  },

  onTitle(event: WechatMiniprogram.Input) {
    this.setData({ titleQuery: event.detail.value });
  },

  search() {
    void this.fetch(1);
  },

  more() {
    if (!this.data.hasMore || this.data.listLoading) return;
    void this.fetch(this.data.page + 1);
  },

  async fetch(page: number) {
    if (this.data.listLoading) return;
    this.setData({
      listLoading: true,
      loading: page === 1,
      error: '',
      emptyText: this.data.titleQuery.trim() ? '没有找到相关书籍' : '暂无推荐书籍',
    });
    try {
      const result = await listRecommendedBooks(
        page,
        20,
        this.data.titleQuery.trim() || undefined,
      );
      const rows: RecommendRow[] = result.items.map((book) => ({
        ...book,
        coverLocalPath: '',
        sourceLabel: bookSourceLabel(book),
      }));
      const previous = page === 1 ? [] : this.data.books;
      const books = page === 1 ? rows : [...previous, ...rows];
      const baseIndex = previous.length;
      this.setData({
        books,
        page,
        hasMore: page * result.pageSize < result.total,
      });
      rows.forEach(async (book, index) => {
        if (!book.coverUrl) return;
        const absoluteIndex = baseIndex + index;
        try {
          const path = await downloadBookCover(book.coverUrl);
          if (this.data.books[absoluteIndex]?.id === book.id) {
            this.setData({ [`books[${absoluteIndex}].coverLocalPath`]: path });
          }
        } catch (_error) {
          // keep placeholder
        }
      });
    } catch (error) {
      this.setData({ error: mapBookError(error) });
      if (page === 1) this.setData({ books: [] });
    } finally {
      this.setData({ listLoading: false, loading: false });
    }
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    wx.navigateTo({ url: `${ROUTES.bookDetail}?id=${encodeURIComponent(id)}` });
  },
});
