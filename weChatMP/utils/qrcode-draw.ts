import QR from './qr-min.js';

export function buildQrMatrix(text: string): number[][] {
  return QR(text) as number[][];
}

export function drawQrToCanvas(
  canvasId: string,
  text: string,
  component: WechatMiniprogram.Component.TrivialInstance | WechatMiniprogram.Page.TrivialInstance,
  sizePx = 240,
): Promise<void> {
  const matrix = buildQrMatrix(text);
  const modules = matrix.length;
  const margin = 2;
  const cell = Math.max(1, Math.floor(sizePx / (modules + margin * 2)));
  const drawSize = cell * (modules + margin * 2);
  const offset = Math.floor((sizePx - drawSize) / 2) + cell * margin;

  return new Promise((resolve) => {
    const ctx = wx.createCanvasContext(canvasId, component);
    ctx.setFillStyle('#ffffff');
    ctx.fillRect(0, 0, sizePx, sizePx);
    ctx.setFillStyle('#111111');
    for (let y = 0; y < modules; y += 1) {
      for (let x = 0; x < modules; x += 1) {
        if (!matrix[y][x]) continue;
        ctx.fillRect(offset + x * cell, offset + y * cell, cell, cell);
      }
    }
    ctx.draw(false, () => resolve());
    setTimeout(() => resolve(), 100);
  });
}
