import { createCanvas } from '@napi-rs/canvas';

// Dedicated subprocess: termination also stops CPU-heavy single-page rendering.
async function render(source: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const dimensions = (width: number, height: number) => {
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 1 ||
      height < 1 ||
      width > 8192 ||
      height > 8192 ||
      Math.ceil(width) * Math.ceil(height) > 8_000_000
    )
      throw new Error('PREVIEW_DIMENSIONS');
  };
  const factory = {
    create(this: void, width: number, height: number) {
      dimensions(width, height);
      const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
      return { canvas, context: canvas.getContext('2d') };
    },
    reset(
      this: void,
      target: { canvas: { width: number; height: number } },
      width: number,
      height: number,
    ) {
      dimensions(width, height);
      target.canvas.width = Math.ceil(width);
      target.canvas.height = Math.ceil(height);
    },
    destroy(this: void, target: { canvas: { width: number; height: number } }) {
      target.canvas.width = 0;
      target.canvas.height = 0;
    },
  };
  const document = await pdfjs.getDocument({
    data: new Uint8Array(source),
    useSystemFonts: true,
    CanvasFactory: class {
      create = factory.create;
      reset = factory.reset;
      destroy = factory.destroy;
    },
  } as never).promise;
  try {
    const pages: Buffer[] = [];
    let pixels = 0,
      bytes = 0;
    for (let n = 1; n <= Math.min(document.numPages, 40); n++) {
      const page = await document.getPage(n);
      const viewport = page.getViewport({ scale: 1.5 });
      dimensions(viewport.width, viewport.height);
      pixels += Math.ceil(viewport.width) * Math.ceil(viewport.height);
      if (pixels > 40_000_000) throw new Error('PREVIEW_TOTAL_PIXELS');
      const target = factory.create(viewport.width, viewport.height);
      await page.render({ canvasContext: target.context, viewport } as never).promise;
      const png = target.canvas.toBuffer('image/png');
      bytes += png.length;
      if (png.length > 8 * 1024 * 1024 || bytes > 32 * 1024 * 1024)
        throw new Error('PREVIEW_TOTAL_BYTES');
      pages.push(png);
      factory.destroy(target);
      page.cleanup();
    }
    process.send?.({ pages, truncated: document.numPages > 40 });
  } finally {
    await document.destroy();
  }
}

process.once('message', (source: Uint8Array) => {
  void render(source).catch(() => process.send?.({ error: 'PREVIEW_FAILED' }));
});
