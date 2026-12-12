type FilenameFile = {
  originalName: string;
  ownerId: string;
  category: string;
  filenameWechatPassedAt: Date | null;
};

const fallbackNames: Record<string, string> = {
  IMAGE: '图片附件',
  AUDIO: '音频附件',
  VIDEO: '视频附件',
  DOCUMENT: '文档附件',
  ARCHIVE: '压缩附件',
};

export function displayFilename(
  file: FilenameFile,
  viewerId: string,
  mode: 'off' | 'sandbox' | 'live' | undefined,
): string {
  if (
    mode === 'off' ||
    mode === 'sandbox' ||
    file.ownerId === viewerId ||
    file.filenameWechatPassedAt
  )
    return file.originalName;
  return fallbackNames[file.category] ?? '附件';
}
