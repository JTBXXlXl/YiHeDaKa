import { ROUTES } from '../../constants/routes';
import { authStore } from '../../stores/auth';
import {
  loadHomeDashboard,
  mapHomeError,
  type HomeTodayItem,
} from '../../services/home-dashboard';
import type { Activity } from '../../services/activities';
import {
  bookService,
  downloadBookCover,
  listRecommendedBooks,
  mapBookError,
  type Book,
} from '../../services/books';

interface RecentBook extends Book {
  coverLocalPath: string;
  readLabel: string;
}

interface RecommendedBook extends Book {
  coverLocalPath: string;
}

function formatReadLabel(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '最近读过';
  return `${date.getMonth() + 1}月${date.getDate()}日阅读`;
}

Page({
  data: {
    nickname: '学习者',
    dateText: '',
    isAuthenticated: false,
    loading: true,
    error: '',
    streakDays: 0,
    pendingToday: [] as HomeTodayItem[],
    doneToday: [] as HomeTodayItem[],
    ongoing: [] as Activity[],
    empty: false,
    recentBooks: [] as RecentBook[],
    booksLoading: false,
    booksError: '',
    recommendedBooks: [] as RecommendedBook[],
    recommendLoading: false,
    recommendError: '',
    showPendingSheet: false,
    showDoneSheet: false,
    showOngoingSheet: false,
    showCreateSheet: false,
  },

  onLoad() {
    const now = new Date();
    this.setData({
      dateText: `${now.getMonth() + 1}月${now.getDate()}日`,
    });
  },

  onShow() {
    const { user, isAuthenticated } = authStore.getState();
    this.setData({
      nickname: user?.nickname || '您好',
      isAuthenticated,
      showPendingSheet: false,
      showDoneSheet: false,
      showOngoingSheet: false,
      showCreateSheet: false,
    });
    if (!isAuthenticated) {
      this.setData({
        loading: false,
        error: '',
        streakDays: 0,
        pendingToday: [],
        doneToday: [],
        ongoing: [],
        empty: true,
        recentBooks: [],
        booksLoading: false,
        booksError: '',
        recommendedBooks: [],
        recommendLoading: false,
        recommendError: '',
      });
      return;
    }
    void this.reload();
    void this.loadRecentBooks();
    void this.loadRecommendedBooks();
  },

  async reload() {
    if (!authStore.getState().isAuthenticated) return;
    this.setData({ loading: true, error: '' });
    try {
      const dashboard = await loadHomeDashboard();
      this.setData({
        streakDays: dashboard.maxStreak || 0,
        pendingToday: dashboard.pendingToday,
        doneToday: dashboard.doneToday,
        ongoing: dashboard.ongoing,
        empty: dashboard.empty,
      });
    } catch (error) {
      this.setData({ error: mapHomeError(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadRecentBooks() {
    this.setData({ booksLoading: true, booksError: '' });
    try {
      const result = await bookService.listMine(1, 4, undefined, 'RECENT_READ');
      const recentBooks: RecentBook[] = result.items.map((book) => ({
        ...book,
        coverLocalPath: '',
        readLabel: formatReadLabel(book.lastReadAt),
      }));
      this.setData({ recentBooks });
      recentBooks.forEach(async (book, index) => {
        if (!book.coverUrl) return;
        try {
          const path = await downloadBookCover(book.coverUrl);
          if (this.data.recentBooks[index]?.id === book.id) {
            this.setData({ [`recentBooks[${index}].coverLocalPath`]: path });
          }
        } catch (_error) {
          // 封面不可读时保留占位。
        }
      });
    } catch (error) {
      this.setData({ booksError: mapBookError(error), recentBooks: [] });
    } finally {
      this.setData({ booksLoading: false });
    }
  },

  goMyBooks() {
    wx.navigateTo({ url: ROUTES.myBooks });
  },

  goBookRecommend() {
    wx.navigateTo({ url: ROUTES.bookRecommend });
  },

  async loadRecommendedBooks() {
    this.setData({ recommendLoading: true, recommendError: '' });
    try {
      const result = await listRecommendedBooks(1, 4);
      const recommendedBooks: RecommendedBook[] = result.items.slice(0, 4).map((book) => ({
        ...book,
        coverLocalPath: '',
      }));
      this.setData({ recommendedBooks });
      recommendedBooks.forEach(async (book, index) => {
        if (!book.coverUrl) return;
        try {
          const path = await downloadBookCover(book.coverUrl);
          if (this.data.recommendedBooks[index]?.id === book.id) {
            this.setData({ [`recommendedBooks[${index}].coverLocalPath`]: path });
          }
        } catch (_error) {
          // 封面不可读时保留占位。
        }
      });
    } catch (error) {
      this.setData({ recommendError: mapBookError(error), recommendedBooks: [] });
    } finally {
      this.setData({ recommendLoading: false });
    }
  },

  openBookDetail(event: WechatMiniprogram.TouchEvent) {
    const { id } = event.currentTarget.dataset as { id?: string };
    if (!id) return;
    wx.navigateTo({
      url: `${ROUTES.bookDetail}?id=${encodeURIComponent(id)}`,
    });
  },

  goBookCreate() {
    wx.navigateTo({ url: ROUTES.bookCreate });
  },

  goLogin() {
    wx.navigateTo({ url: ROUTES.login });
  },

  goLeaderboard() {
    if (!this.data.isAuthenticated) {
      this.goLogin();
      return;
    }
    wx.navigateTo({ url: ROUTES.globalLeaderboard });
  },

  openCreateSheet() {
    if (!this.data.isAuthenticated) {
      this.goLogin();
      return;
    }
    this.setData({ showCreateSheet: true });
  },

  closeCreateSheet() {
    this.setData({ showCreateSheet: false });
  },

  closePendingSheet() {
    this.setData({ showPendingSheet: false });
  },

  closeDoneSheet() {
    this.setData({ showDoneSheet: false });
  },

  closeOngoingSheet() {
    this.setData({ showOngoingSheet: false });
  },

  onDynamicTap(event: WechatMiniprogram.TouchEvent) {
    const key = String(event.currentTarget.dataset.key || '');
    if (key === 'pending') {
      this.setData({ showPendingSheet: true });
      return;
    }
    if (key === 'done') {
      this.setData({ showDoneSheet: true });
      return;
    }
    if (key === 'ongoing') {
      this.setData({ showOngoingSheet: true });
    }
  },

  goCreateActivity() {
    if (!this.data.isAuthenticated) {
      this.goLogin();
      return;
    }
    this.setData({
      showCreateSheet: false,
      showPendingSheet: false,
      showDoneSheet: false,
      showOngoingSheet: false,
    });
    wx.navigateTo({ url: ROUTES.activityEntry });
  },

  goCreateGroup() {
    if (!this.data.isAuthenticated) {
      this.goLogin();
      return;
    }
    this.setData({ showCreateSheet: false });
    wx.navigateTo({ url: ROUTES.groupCreate });
  },

  openActivityFromSheet(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    if (!id) return;
    this.setData({
      showPendingSheet: false,
      showDoneSheet: false,
      showOngoingSheet: false,
      showCreateSheet: false,
    });
    wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
  },

  openTodayAction(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id || '');
    const type = String(event.currentTarget.dataset.type || 'CHECKIN');
    const status = String(event.currentTarget.dataset.status || '');
    if (!id) return;
    this.setData({
      showPendingSheet: false,
      showDoneSheet: false,
      showOngoingSheet: false,
    });
    if (status === 'done') {
      wx.navigateTo({ url: `${ROUTES.activityDetail}?id=${encodeURIComponent(id)}` });
      return;
    }
    if (type === 'SIGNIN') {
      wx.navigateTo({ url: `${ROUTES.signinJoin}?activityId=${encodeURIComponent(id)}` });
      return;
    }
    wx.navigateTo({ url: `${ROUTES.checkinSubmit}?activityId=${encodeURIComponent(id)}` });
  },

  preventMove() {},

  noop() {},
});
