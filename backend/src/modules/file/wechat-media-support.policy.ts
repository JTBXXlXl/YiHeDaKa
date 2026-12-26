/** Categories WeChat media_check_async can review (<=10 MiB). */
export const WECHAT_REVIEWABLE_CATEGORIES = new Set(['IMAGE', 'AUDIO']);

export const WECHAT_MEDIA_MAX_BYTES = 10 * 1024 * 1024;

/** Attachments WeChat cannot review; upload/bind without pushing media_check. */
export const WECHAT_REVIEW_SKIP_CATEGORIES = new Set(['DOCUMENT', 'ARCHIVE', 'VIDEO']);

export function isWechatReviewableMedia(
  category: string,
  sizeBytes: number | bigint,
): boolean {
  if (!WECHAT_REVIEWABLE_CATEGORIES.has(category)) return false;
  const size = typeof sizeBytes === 'bigint' ? sizeBytes : BigInt(sizeBytes);
  return size <= BigInt(WECHAT_MEDIA_MAX_BYTES);
}

export function skipsWechatMediaReview(category: string): boolean {
  return WECHAT_REVIEW_SKIP_CATEGORIES.has(category);
}

/** Non-owner visibility when live: IMAGE/AUDIO need WeChat PASSED; skipped categories need audit PASSED only. */
export function isLiveMediaVisibleToOthers(file: {
  category: string;
  auditStatus: string;
  /** Required when resolving via wechatReview; optional when wechatPassed is provided. */
  objectKey?: string;
  etag?: string | null;
  wechatReview?: { state: string; objectKey: string; etag: string | null } | null;
  wechatPassed?: boolean;
}): boolean {
  if (file.auditStatus !== 'PASSED') return false;
  if (skipsWechatMediaReview(file.category)) return true;
  if (typeof file.wechatPassed === 'boolean') return file.wechatPassed;
  if (file.objectKey === undefined) return false;
  return (
    file.wechatReview?.state === 'PASSED' &&
    file.wechatReview.objectKey === file.objectKey &&
    file.wechatReview.etag === file.etag
  );
}