import { TOUR_TOTAL, TOUR_PRACTICE_URL, TOUR_STEPS, readTour, finishTour, subscribeTour, tourLayout, type TourRect } from '../../utils/onboarding';
import { getTheme } from '../../utils/theme';

const subscriptions = new WeakMap<object, () => void>();
Component({
  properties: {
    pageKey: { type: String, value: '' },
    ready: { type: Boolean, value: false },
    fallback: { type: Boolean, value: false },
  },
  data: {
    visible: false, busy: false, active: false, revision: 0, step: 0, total: TOUR_TOTAL, dots: Array.from({ length: TOUR_TOTAL }, (_, i) => i),
    title: '', body: '', action: '', fallbackMode: false,
    layout: tourLayout({ left: 0, top: 0, width: 0, height: 0 }, 375, 667), colors: '',
  },
  lifetimes: {
    attached() {
      this.setData({ active: true });
      subscriptions.set(this, subscribeTour(() => this.refresh()));
      this.refresh();
    },
    ready() { this.refresh(); },
    detached() {
      this.setData({ active: false });
      this.setData({ revision: this.data.revision + 1 });
      subscriptions.get(this)?.();
      subscriptions.delete(this);
    },
  },
  pageLifetimes: {
    show() { this.setData({ active: true }); this.setData({ busy: false }); this.refresh(); },
    hide() { this.setData({ active: false }); this.setData({ revision: this.data.revision + 1 }); this.setData({ visible: false }); },
    resize() { this.refresh(); },
  },
  observers: { 'ready, fallback': function () { this.refresh(); } },
  methods: {
    noop() {},
    refresh() {
      const revision = this.data.revision + 1;
      this.setData({ revision });
      const state = readTour();
      const step = state && TOUR_STEPS[state.step];
      if (!this.data.active || !this.properties.ready || state?.status !== 'ACTIVE' || step?.page !== this.properties.pageKey) {
        this.setData({ visible: false });
        return;
      }
      const theme = getTheme();
      this.setData({ step: state.step, title: step.title, body: step.body, action: step.action,
        colors: `--tour-strong:${theme.strong};--tour-soft:${theme.soft};--tour-accent:${theme.accent};--tour-border:${theme.border};` });
      wx.nextTick(() => this.measure(revision, false));
    },
    measure(revision: number, scrolled: boolean) {
      if (!this.data.active || revision !== this.data.revision) return;
      const state = readTour();
      const step = state && TOUR_STEPS[state.step];
      if (!step) return;
      if (this.properties.fallback) { this.showFallback(); return; }
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      wx.createSelectorQuery().select(step.selector).boundingClientRect().exec((results) => {
        if (!this.data.active || revision !== this.data.revision) return;
        const rect = results[0] as TourRect | null;
        if (!rect || rect.width <= 0 || rect.height <= 0) { this.showFallback(); return; }
        if (!scrolled && (rect.top < 12 || rect.top + rect.height > info.windowHeight - 24)) {
          wx.createSelectorQuery().selectViewport().scrollOffset().exec((offsets) => {
            if (!this.data.active || revision !== this.data.revision) return;
            wx.pageScrollTo({ scrollTop: Math.max(0, (offsets[0]?.scrollTop || 0) + rect.top - 48), duration: 0,
              complete: () => wx.nextTick(() => this.measure(revision, true)) });
          });
          return;
        }
        if (rect.top < 0 || rect.top + rect.height > info.windowHeight) { this.showFallback(); return; }
        this.setData({ visible: true, busy: false, fallbackMode: false,
          layout: tourLayout(rect, info.windowWidth, info.windowHeight) }, () => {
          this.createSelectorQuery().select('.tour-card').boundingClientRect().exec((cards) => {
            if (!this.data.active || revision !== this.data.revision) return;
            const cardHeight = (cards[0] as TourRect | null)?.height;
            if (!cardHeight) return;
            const layout = tourLayout(rect, info.windowWidth, info.windowHeight, cardHeight);
            if (!layout.below && layout.cardTop + cardHeight + 12 > layout.top) {
              if (scrolled || rect.height + cardHeight + 84 > info.windowHeight) {
                this.showFallback();
                return;
              }
              wx.createSelectorQuery().selectViewport().scrollOffset().exec((offsets) => {
                if (!this.data.active || revision !== this.data.revision) return;
                wx.pageScrollTo({ scrollTop: Math.max(0, (offsets[0]?.scrollTop || 0) + rect.top - 32), duration: 0,
                  complete: () => wx.nextTick(() => this.measure(revision, true)) });
              });
              return;
            }
            this.setData({ layout });
          });
        });
      });
    },
    showFallback() {
      this.setData({ visible: true, busy: false, fallbackMode: true, title: '直接试试打卡',
        body: '暂时无法继续浏览公开内容。可以直接进入第 4 步，无需登录，也不会提交真实数据。' });
    },
    onTarget() {
      if (this.data.busy) return;
      this.setData({ busy: true });
      this.triggerEvent('target', { step: this.data.step });
    },
    release() { this.setData({ busy: false }); },
    onSkip() { finishTour('DISMISSED'); },
    onPractice() {
      if (this.data.busy) return;
      this.setData({ busy: true });
      wx.navigateTo({ url: TOUR_PRACTICE_URL, fail: () => {
        this.release();
        wx.showToast({ title: '练习未能打开，请重试', icon: 'none' });
      } });
    },
  },
});
