import { themeImages, displayImageSource, ThemeImageKind } from '../../constants/theme-images';

Component({
  externalClasses: ['custom-class'],
  properties: {
    themeId: { type: String, value: '' },
    src: { type: String, value: '' },
    kind: { type: String, value: 'image' },
    mode: { type: String, value: 'aspectFill' },
    label: { type: String, value: '' },
  },
  data: { status: 'empty', observedSrc: '', renderSrc: '', fallbackSrc: '', fallbackMode: 'aspectFit' },
  observers: {
    'themeId, kind': function(themeId: string, kind: string) {
      const images = themeImages(themeId);
      const key: ThemeImageKind = kind === 'avatar' || kind === 'cover' || kind === 'book' ? kind : 'image';
      this.setData({ fallbackSrc: images[key], fallbackMode: key === 'avatar' || key === 'cover' ? 'aspectFill' : 'aspectFit' });
      const renderSrc = displayImageSource(this.data.src, kind);
      if (renderSrc !== this.data.renderSrc) this.setData({ renderSrc, status: renderSrc ? 'loading' : 'empty' });
    },
    src(value: string) {
      const renderSrc = displayImageSource(value, this.data.kind);
      if (value === this.data.observedSrc && renderSrc === this.data.renderSrc) return;
      this.setData({ observedSrc: value, renderSrc, status: renderSrc ? 'loading' : 'empty' });
    },
  },
  lifetimes: {
    attached() {
      const images = themeImages(this.data.themeId);
      const kind = this.data.kind;
      this.setData({ fallbackSrc: images[kind === 'avatar' || kind === 'cover' || kind === 'book' ? kind : 'image'],
        fallbackMode: kind === 'avatar' || kind === 'cover' ? 'aspectFill' : 'aspectFit' });
    },
  },
  methods: {
    loaded(e: WechatMiniprogram.CustomEvent) {
      if (e.currentTarget.dataset.src !== this.data.renderSrc) return;
      this.setData({ status: 'ready' });
      this.triggerEvent('load', e.detail);
    },
    failed(e: WechatMiniprogram.CustomEvent) {
      if (e.currentTarget.dataset.src !== this.data.renderSrc) return;
      this.setData({ status: 'error' });
      this.triggerEvent('error', e.detail);
    },
  },
});
