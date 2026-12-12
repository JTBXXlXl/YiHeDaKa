import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';

/** Existing integration tests can isolate their business logic from WeChat network calls. */
export const allowContentSafety = {
  assertTextAllowed: () => Promise.resolve(),
} as unknown as ContentSafetyService;

export const acceptMediaReview = {
  submit: () => Promise.resolve(),
} as unknown as WechatMediaReviewService;
