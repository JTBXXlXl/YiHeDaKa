import {
  bookService,
  mapBookPreviewError,
  mapPreviewPages,
  readerCopy,
} from '../../services/books';

const ZOOM_MIN = 1;
const ZOOM_MAX = 2.5;

function downloadPage(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.downloadFile({ url, success: ({ statusCode, tempFilePath }) => {
      if (statusCode === 200 && tempFilePath) resolve(tempFilePath);
      else reject(new Error('页图下载失败'));
    }, fail: reject });
  });
}

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function touchDistance(
  a: { clientX: number; clientY: number },
  b: { clientX: number; clientY: number },
): number {
  const dx = a.clientX - b.clientX;
  const dy = a.clientY - b.clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

Component({
  properties: {
    bookId: { type: String, value: '' },
    fullHeight: { type: Boolean, value: false },
    zoom: { type: Number, value: 1 },
  },

  data: {
    loading: true,
    error: '',
    pages: [] as Array<{ page: number; displayUrl: string; expiresAt: string }>,
    truncated: false,
    showFallbackHint: false,
    loadingHint: readerCopy.previewLoading,
    unavailableHint: readerCopy.previewUnavailable,
    truncatedHint: readerCopy.previewTruncated,
    fallbackHint: readerCopy.systemDocFallbackHint,
    openSystemLabel: readerCopy.openSystemViewer,
    pageWidthPercent: 100,
    pinching: false,
  },

  observers: {
    bookId() {
      if (this.properties.bookId) void this.load();
    },
    zoom(value: number) {
      const zoom = Number.isFinite(value) && value > 0 ? value : 1;
      this.setData({ pageWidthPercent: Math.round(100 * zoom) });
    },
  },

  methods: {
    hostState(): {
      requestId: number;
      loadingBookId: string;
      pinchStartDistance: number;
      pinchStartZoom: number;
    } {
      const anyThis = this as unknown as {
        _previewHost?: {
          requestId: number;
          loadingBookId: string;
          pinchStartDistance: number;
          pinchStartZoom: number;
        };
      };
      if (!anyThis._previewHost) {
        anyThis._previewHost = {
          requestId: 0,
          loadingBookId: '',
          pinchStartDistance: 0,
          pinchStartZoom: 1,
        };
      }
      return anyThis._previewHost;
    },

    onTouchStart(event: WechatMiniprogram.TouchEvent) {
      if (event.touches.length < 2) return;
      const host = this.hostState();
      host.pinchStartDistance = touchDistance(event.touches[0], event.touches[1]);
      host.pinchStartZoom = Number(this.properties.zoom) || 1;
      this.setData({ pinching: true });
      this.triggerEvent('pinching', { pinching: true });
    },

    onTouchMove(event: WechatMiniprogram.TouchEvent) {
      const host = this.hostState();
      if (!this.data.pinching || event.touches.length < 2 || host.pinchStartDistance <= 0) return;
      const distance = touchDistance(event.touches[0], event.touches[1]);
      const zoom = clampZoom(host.pinchStartZoom * (distance / host.pinchStartDistance));
      this.triggerEvent('zoomchange', { zoom });
    },

    onTouchEnd(event: WechatMiniprogram.TouchEvent) {
      if (event.touches.length >= 2) return;
      const host = this.hostState();
      host.pinchStartDistance = 0;
      if (this.data.pinching) {
        this.setData({ pinching: false });
        this.triggerEvent('pinching', { pinching: false });
      }
    },

    reload() {
      void this.load();
    },

    async load() {
      const bookId = (this.properties.bookId || '').trim();
      if (!bookId) {
        this.setData({
          loading: false,
          error: '缺少书本 ID',
          pages: [],
          showFallbackHint: true,
        });
        return;
      }
      const host = this.hostState();
      if (host.loadingBookId === bookId) return;
      host.loadingBookId = bookId;
      const requestId = ++host.requestId;
      this.setData({ loading: true, error: '', showFallbackHint: false });
      try {
        const preview = await bookService.contentPreview(bookId);
        if (host.requestId !== requestId || (this.properties.bookId || '').trim() !== bookId) return;
        const mapped = mapPreviewPages(preview);
        const pages: Array<{ page: number; displayUrl: string; expiresAt: string }> = [];
        for (let index = 0; index < mapped.length; index += 4) {
          const batch = await Promise.all(mapped.slice(index, index + 4).map(async (page) => ({
            page: page.page,
            displayUrl: await downloadPage(page.url),
            expiresAt: page.expiresAt,
          })));
          pages.push(...batch);
        }
        if (host.requestId !== requestId || (this.properties.bookId || '').trim() !== bookId) return;
        this.setData({
          loading: false,
          error: '',
          pages,
          truncated: Boolean(preview.truncated),
          showFallbackHint: pages.length === 0,
        });
        this.triggerEvent('ready', {
          pageCount: preview.pageCount,
          truncated: preview.truncated,
        });
      } catch (error) {
        if (host.requestId !== requestId || (this.properties.bookId || '').trim() !== bookId) return;
        this.setData({
          loading: false,
          error: mapBookPreviewError(error),
          pages: [],
          truncated: false,
          showFallbackHint: true,
        });
        this.triggerEvent('error', { message: mapBookPreviewError(error) });
      } finally {
        if (host.requestId === requestId) host.loadingBookId = '';
      }
    },

    onImageError() {
      this.setData({ showFallbackHint: true });
    },

    onOpenSystemViewer() {
      this.triggerEvent('opensystem', { bookId: this.properties.bookId });
    },
  },
});
