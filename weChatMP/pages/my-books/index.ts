import { ROUTES } from '../../constants/routes';
import {
  Book,
  bookCopy,
  bookService,
  downloadBookCover,
  mapBookError,
  publicationStatusLabel,
} from '../../services/books';

interface BookRow extends Book {
  author: string;
  statusLabel: string;
  statusTone: string;
  coverLocalPath: string;
  readLabel: string;
}

function formatLastReadAt(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = `${date.getHours()}`.padStart(2, '0');
  const minutes = `${date.getMinutes()}`.padStart(2, '0');
  return `${month}月${day}日 ${hours}:${minutes}`;
}

function statusToneOf(label: string): string {
  if (!label) return '';
  if (label === bookCopy.publicationApproved) return 'tone-primary';
  if (label === bookCopy.publicationPending) return 'tone-warn';
  if (label === bookCopy.publicationRejected || label === '已归档') return 'tone-danger';
  return '';
}

/** 私有默认态不展示；仅突出审核/公开/归档等状态。 */
function visibleStatusLabel(book: Book): string {
  if (book.status === 'ARCHIVED') return '已归档';
  const label = publicationStatusLabel(book);
  if (label === bookCopy.publicationPrivate) return '';
  return label;
}

Page({
  data: {
    loading: true,
    error: '',
    notice: '',
    books: [] as BookRow[],
    page: 1,
    total: 0,
    hasMore: false,
    listLoading: false,
    titleQuery: '',
    emptyText: bookCopy.myBooksEmpty,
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

  openCreate() {
    wx.navigateTo({
      url: `${ROUTES.bookCreate}?return=event`,
      events: {
        created: () => {
          void this.fetch(1);
        },
      },
    });
  },

  openDetail(event: WechatMiniprogram.TouchEvent) {
    const { id } = event.currentTarget.dataset as { id?: string };
    if (!id) return;
    wx.navigateTo({
      url: `${ROUTES.bookDetail}?id=${encodeURIComponent(id)}`,
    });
  },

  toRow(book: Book): BookRow {
    const statusLabel = visibleStatusLabel(book);
    return {
      ...book,
      author: (book.author || '').trim(),
      statusLabel,
      statusTone: statusToneOf(statusLabel),
      coverLocalPath: '',
      readLabel: formatLastReadAt(book.lastReadAt),
    };
  },

  async fetch(page: number) {
    if (this.data.listLoading) return;
    this.setData({ listLoading: true, loading: page === 1, error: '' });
    try {
      const result = await bookService.listMine(page, 8, this.data.titleQuery || undefined, 'RECENT_READ');
      const previousLength = page === 1 ? 0 : this.data.books.length;
      const rows: BookRow[] = result.items.map((book) => this.toRow(book));
      this.setData({
        books: page === 1 ? rows : [...this.data.books, ...rows],
        page,
        total: result.total,
        hasMore: page * result.pageSize < result.total,
        error: '',
      });
      void this.hydrateCovers(previousLength, rows);
    } catch (error) {
      this.setData({ error: mapBookError(error) });
    } finally {
      this.setData({ listLoading: false, loading: false });
    }
  },

  async hydrateCovers(startIndex: number, rows: BookRow[]) {
    for (let i = 0; i < rows.length; i += 1) {
      const book = rows[i];
      if (!book.coverUrl) continue;
      try {
        const coverLocalPath = await downloadBookCover(book.coverUrl);
        const index = startIndex + i;
        if (this.data.books[index]?.id !== book.id) continue;
        this.setData({ [`books[${index}].coverLocalPath`]: coverLocalPath });
      } catch (_error) {
        // 封面仅创建者可读；失败时保留占位
      }
    }
  },

  more() {
    void this.fetch(this.data.page + 1);
  },
});
