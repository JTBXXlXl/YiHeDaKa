import { DEFAULT_THEME_ICONS } from '../../constants/theme-icons';
import { themeImages, displayImageSource } from '../../constants/theme-images';
Component({
  externalClasses: ['custom-class'],
  properties: {
    themeId: { type: String, value: '' },
    themeIcons: { type: Object, value: DEFAULT_THEME_ICONS },
    src: { type: String, value: '' },
    kind: { type: String, value: 'image' },
    mode: { type: String, value: 'aspectFill' },
    label: { type: String, value: '' },
  },
  data: { status: 'empty', observedSrc: '', renderSrc: '', fallbackSrc: themeImages('').image },
  observers: {
    'themeId, kind': function(themeId: string, kind: string) {
      const images = themeImages(themeId);
      this.setData({ fallbackSrc: kind === 'cover' ? images.cover : images.image });
      const renderSrc = displayImageSource(this.data.src, kind);
      if (renderSrc !== this.data.renderSrc) this.setData({ renderSrc, status: renderSrc ? 'loading' : 'empty' });
    },
    src(value: string) {
      // Updating an image array can resend unchanged URLs. Keep loaded images visible.
      const renderSrc = displayImageSource(value, this.data.kind);
      if (value === this.data.observedSrc && renderSrc === this.data.renderSrc) return;
      this.setData({ observedSrc: value, renderSrc, status: renderSrc ? 'loading' : 'empty' });
    },
  },
  methods: {
    loaded(e: WechatMiniprogram.CustomEvent) {
      if (e.currentTarget.dataset.src !== this.data.renderSrc) return;
      this.setData({ status: 'ready' }); this.triggerEvent('load', e.detail);
    },
    failed(e: WechatMiniprogram.CustomEvent) {
      if (e.currentTarget.dataset.src !== this.data.renderSrc) return;
      this.setData({ status: 'error' }); this.triggerEvent('error', e.detail);
    },
  },
});
