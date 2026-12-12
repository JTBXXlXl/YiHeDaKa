let pending: { userId: string; fileId: string; localPath: string } | null = null;

export function setPendingAvatar(userId: string, fileId: string, localPath: string): void {
  pending = { userId, fileId, localPath };
}

export function getPendingAvatar(userId: string): string {
  return pending?.userId === userId ? pending.localPath : '';
}

export function getPendingAvatarFileId(userId: string): string {
  return pending?.userId === userId ? pending.fileId : '';
}

export function clearPendingAvatar(userId: string): void {
  if (pending?.userId === userId) pending = null;
}
