import { showModal } from './ui-overlay';
import { AppError } from '../services/http';
import type { PosterCarrier } from '../services/invites';

export type AlbumSaveErrorCode =
  | 'ALBUM_AUTH_DENIED'
  | 'ALBUM_AUTH_UNAVAILABLE'
  | 'POSTER_ASSET_INVALID'
  | 'DEVICE_STORAGE'
  | 'ALBUM_SAVE_FAILED';

export function isInviteAssetExpired(iso: string, now = Date.now()): boolean {
  return !iso || (Date.parse(iso) || 0) <= now;
}

export function formatPosterExpiry(iso: string): string {
  const time = Date.parse(iso);
  if (!time) return '有效期见邀请详情';
  const date = new Date(time);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour = `${date.getHours()}`.padStart(2, '0');
  const minute = `${date.getMinutes()}`.padStart(2, '0');
  return `有效期至 ${month}月${day}日 ${hour}:${minute}`;
}

export function wrapPosterText(
  measureWidth: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  if (!text) return [];
  const lines: string[] = [];
  let current = '';
  for (const ch of Array.from(text)) {
    const next = current + ch;
    if (current && measureWidth(next) > maxWidth) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = next;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length > maxLines) return lines.slice(0, maxLines);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < text.length) {
      let last = lines[maxLines - 1];
      while (last && measureWidth(`${last}…`) > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

export function classifyAlbumSaveError(error: unknown): { code: AlbumSaveErrorCode; message: string } {
  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : String((error as { errMsg?: string })?.errMsg || '');
  const msg = raw.toLowerCase();
  if (/auth deny|authorize|permission|scope\.writephotosalbum|authdenied|用户拒绝|没有权限|未授权/.test(msg)) {
    return { code: 'ALBUM_AUTH_DENIED', message: '相册权限被拒绝，可前往设置开启后重新保存' };
  }
  if (/expire|not exist|temp|enoent|no such file|file not|临时文件|失效|找不到文件/.test(msg)) {
    return { code: 'POSTER_ASSET_INVALID', message: '海报临时文件已失效，请重新生成后再保存' };
  }
  if (/storage|space|disk|满了|空间不足|存储/.test(msg)) {
    return { code: 'DEVICE_STORAGE', message: '设备存储异常，请清理空间后重试' };
  }
  return { code: 'ALBUM_SAVE_FAILED', message: '保存失败，请重试或重新生成海报' };
}

export function ensureWritePhotosAlbum(): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.getSetting({
      success: (setting) => {
        const auth = setting.authSetting['scope.writePhotosAlbum'];
        if (auth === true) {
          resolve();
          return;
        }
        if (auth === false) {
          promptOpenSetting(resolve, reject);
          return;
        }
        wx.authorize({
          scope: 'scope.writePhotosAlbum',
          success: () => resolve(),
          fail: () => promptOpenSetting(resolve, reject),
        });
      },
      fail: () => reject(new AppError('无法检查相册权限，请稍后重试', 'ALBUM_AUTH_UNAVAILABLE')),
    });
  });
}

function promptOpenSetting(resolve: () => void, reject: (error: AppError) => void): void {
  showModal({
    title: '需要相册权限',
    content: '保存邀请海报需要写入系统相册。请在设置中开启相册权限后重试。',
    confirmText: '去设置',
    cancelText: '暂不',
    success: (modal) => {
      if (!modal.confirm) {
        reject(new AppError('已取消授权，可稍后重新保存', 'ALBUM_AUTH_DENIED'));
        return;
      }
      wx.openSetting({
        success: (opened) => {
          if (opened.authSetting['scope.writePhotosAlbum']) resolve();
          else reject(new AppError('未开启相册权限，可前往设置后重试', 'ALBUM_AUTH_DENIED'));
        },
        fail: () => reject(new AppError('无法打开设置，请稍后重试', 'ALBUM_AUTH_UNAVAILABLE')),
      });
    },
    fail: () => reject(new AppError('无法引导授权，请稍后重试', 'ALBUM_AUTH_UNAVAILABLE')),
  });
}

export function savePosterToAlbum(filePath: string): Promise<void> {
  return ensureWritePhotosAlbum().then(
    () =>
      new Promise<void>((resolve, reject) => {
        wx.saveImageToPhotosAlbum({
          filePath,
          success: () => resolve(),
          fail: (error) => {
            const classified = classifyAlbumSaveError(error);
            reject(new AppError(classified.message, classified.code));
          },
        });
      }),
  );
}

function loadCanvasImage(canvas: WechatMiniprogram.Canvas, src: string): Promise<WechatMiniprogram.Image> {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = (error) => reject(error || new Error('image load failed'));
    image.src = src;
  });
}

function exportCanvas(canvas: WechatMiniprogram.Canvas): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      fileType: 'png',
      quality: 1,
      success: (result) => resolve(result.tempFilePath),
      fail: (error) => reject(error),
    });
  });
}

export async function composeInvitePoster(input: {
  query: () => WechatMiniprogram.SelectorQuery;
  selector?: string;
  config: PosterCarrier;
  qrPath: string;
  logoPath?: string;
}): Promise<string> {
  const selector = input.selector || '#posterCanvas';
  const { width: logicalWidth, height: logicalHeight } = input.config.size;
  const node = await new Promise<{ canvas: WechatMiniprogram.Canvas; width: number; height: number }>((resolve, reject) => {
    input
      .query()
      .select(selector)
      .fields({ node: true, size: true })
      .exec((res) => {
        const item = res?.[0] as { node?: WechatMiniprogram.Canvas; width?: number; height?: number } | undefined;
        if (!item?.node) {
          reject(new AppError('海报画布不可用，请重试', 'POSTER_CANVAS_UNAVAILABLE'));
          return;
        }
        resolve({ canvas: item.node, width: item.width || logicalWidth, height: item.height || logicalHeight });
      });
  });

  const canvas = node.canvas;
  const ctx = canvas.getContext('2d') as WechatMiniprogram.CanvasRenderingContext.CanvasRenderingContext2D | null;
  if (!ctx) throw new AppError('海报画布不可用，请重试', 'POSTER_CANVAS_UNAVAILABLE');

  const windowInfo = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
  const dpr = windowInfo.pixelRatio || 2;
  canvas.width = logicalWidth * dpr;
  canvas.height = logicalHeight * dpr;
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#FCFAF6';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  const cardX = 48;
  const cardY = 72;
  const cardW = logicalWidth - 96;
  const cardH = logicalHeight - 144;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fill();

  let cursorY = cardY + 56;
  if (input.logoPath) {
    try {
      const logo = await loadCanvasImage(canvas, input.logoPath);
      const logoSize = 72;
      ctx.drawImage(logo, (logicalWidth - logoSize) / 2, cursorY, logoSize, logoSize);
      cursorY += logoSize + 28;
    } catch {
      // logo is optional decorative branding
    }
  }

  ctx.fillStyle = '#FF2D78';
  ctx.font = '600 36px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('易合打卡', logicalWidth / 2, cursorY);
  cursorY += 56;

  ctx.fillStyle = '#3B1F2B';
  ctx.font = '600 44px sans-serif';
  const titleLines = wrapPosterText((text) => ctx.measureText(text).width, input.config.title || '圈子邀请', cardW - 80, 3);
  for (const line of titleLines) {
    ctx.fillText(line, logicalWidth / 2, cursorY);
    cursorY += 58;
  }

  cursorY += 12;
  ctx.fillStyle = '#8B5A6B';
  ctx.font = '400 28px sans-serif';
  ctx.fillText(input.config.subtitle || '扫码加入学习活动', logicalWidth / 2, cursorY);
  cursorY += 48;

  const qrSize = 420;
  const qrX = (logicalWidth - qrSize) / 2;
  const qrY = Math.max(cursorY, 420);
  ctx.fillStyle = '#FFE0EC';
  roundRect(ctx, qrX - 24, qrY - 24, qrSize + 48, qrSize + 48, 24);
  ctx.fill();

  try {
    const qr = await loadCanvasImage(canvas, input.qrPath);
    ctx.drawImage(qr, qrX, qrY, qrSize, qrSize);
  } catch {
    throw new AppError('海报临时文件已失效，请重新生成后再保存', 'POSTER_ASSET_INVALID');
  }

  ctx.fillStyle = '#B07A8C';
  ctx.font = '400 24px sans-serif';
  ctx.fillText(formatPosterExpiry(input.config.inviteExpiresAt), logicalWidth / 2, qrY + qrSize + 64);
  ctx.fillText('长按识别小程序码加入', logicalWidth / 2, qrY + qrSize + 104);

  try {
    return await exportCanvas(canvas);
  } catch (error) {
    const classified = classifyAlbumSaveError(error);
    if (classified.code === 'POSTER_ASSET_INVALID') {
      throw new AppError(classified.message, classified.code);
    }
    throw new AppError('海报导出失败，请重新生成', 'POSTER_EXPORT_FAILED');
  }
}

function roundRect(
  ctx: WechatMiniprogram.CanvasRenderingContext.CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
