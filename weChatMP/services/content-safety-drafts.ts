import { request } from './http';
import type { UpdateUserProfileInput, UserProfile } from './user-profile';

export interface ContentSafetyDraft {
  id: string;
  kind: string;
  decision: string;
  expiresAt: string;
  snapshot: UpdateUserProfileInput;
}

export function savedSafetyDraftId(error: unknown): string {
  const details = (error as { details?: { draftSaved?: boolean; draftId?: unknown } })?.details;
  return details?.draftSaved && typeof details.draftId === 'string' ? details.draftId : '';
}

export const contentSafetyDraftService = {
  detail(id: string) {
    return request<ContentSafetyDraft>({ path: `/content-safety/drafts/${encodeURIComponent(id)}`, showErrorToast: false });
  },
  updateProfile(id: string, input: UpdateUserProfileInput) {
    return request<ContentSafetyDraft, UpdateUserProfileInput>({
      path: `/me/profile/drafts/${encodeURIComponent(id)}`, method: 'PUT', data: input, showErrorToast: false,
    });
  },
  retryProfile(id: string) {
    return request<UserProfile>({
      path: `/me/profile/drafts/${encodeURIComponent(id)}/retry`, method: 'POST', data: {}, showErrorToast: false,
    });
  },
};
