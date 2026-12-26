import { registerOverlayBackHandler } from '../../utils/ui-overlay';
const backReleases = new WeakMap<object, () => void>();
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
Component({
  properties: { value: { type: String, value: '09:00' }, disabled: Boolean },
  data: { visible: false, draft: [9, 0], hours, minutes },
  lifetimes: { detached() { backReleases.get(this)?.(); backReleases.delete(this); } },
  pageLifetimes: { hide() { this.close(); } },
  methods: {
    open() {
      if (this.data.disabled) return;
      const parts = this.data.value.split(':').map(Number);
      this.setData({ visible: true, draft: [parts[0] || 0, parts[1] || 0] });
      backReleases.get(this)?.();
      backReleases.set(this, registerOverlayBackHandler(this.getPageId(), () => this.close()));
    },
    close() { backReleases.get(this)?.(); backReleases.delete(this); this.setData({ visible: false }); },
    change(e: WechatMiniprogram.CustomEvent<{ value: number[] }>) { this.setData({ draft: e.detail.value }); },
    confirm() {
      const [hour, minute] = this.data.draft;
      this.close();
      this.triggerEvent('change', { value: `${hours[hour]}:${minutes[minute]}` });
    },
  },
});
