import { request } from './http';

export type FileAccessMode = 'PREVIEW' | 'DOWNLOAD';

export interface FileMetadata {
  id: string;
  activityId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  status: string;
  auditStatus?: 'PENDING' | 'PASSED' | 'REJECTED';
  uploadedAt: string;
  videoDurationMs?: number | null;
  coverStatus?: string | null;
}

export interface FileAccess {
  url: string;
  expiresAt: string;
  mode: FileAccessMode;
}

export const fileService = {
  metadata: (id: string) =>
    request<FileMetadata>({ path: `/files/${encodeURIComponent(id)}`, showErrorToast: false }),
  access: (id: string, mode: FileAccessMode) =>
    request<FileAccess, { mode: FileAccessMode }>({
      path: `/files/${encodeURIComponent(id)}/access`,
      method: 'POST',
      data: { mode },
      showErrorToast: false,
    }),
  coverAccess: (id: string) =>
    request<FileAccess>({
      path: `/files/${encodeURIComponent(id)}/cover/access`,
      method: 'POST',
      showErrorToast: false,
    }),
};
