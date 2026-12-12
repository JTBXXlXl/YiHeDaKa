import { AppError } from '../../services/http';
import {
  classifyAudioFile,
  DEFAULT_UPLOAD_LIMITS,
  normalizeUploadMimeType,
  uploadService,
} from '../../services/uploads';
import { putUploadObject } from '../../utils/cos-put';
import { newIdempotencyKey } from '../../utils/idempotency';

export type ReadingAudioUploadResult = {
  fileId: string;
  sessionId: string;
};

export async function uploadReadingAudio(input: {
  activityId: string;
  batchId: string;
  tempPath: string;
  onProgress?: (value: number) => void;
  onAbortReady?: (abort: (() => void) | null) => void;
}): Promise<ReadingAudioUploadResult> {
  const sizeBytes = await new Promise<number>((resolve, reject) => {
    wx.getFileSystemManager().getFileInfo({
      filePath: input.tempPath,
      success: ({ size }) => resolve(size),
      fail: (error) => reject(new AppError(error.errMsg || '无法读取录音文件', 'FILE_READ_FAILED')),
    });
  });
  if (sizeBytes > DEFAULT_UPLOAD_LIMITS.maxAudioBytes) {
    throw new AppError(`单个录音不能超过 ${DEFAULT_UPLOAD_LIMITS.maxAudioBytes / (1024 * 1024)} MB`, 'VALIDATION_FAILED');
  }
  const classified = await classifyAudioFile(input.tempPath);
  const mimeType = normalizeUploadMimeType(classified.mimeType);
  const key = await newIdempotencyKey('upload-audio');
  input.onProgress?.(25);
  let sessionId = '';
  try {
    const session = await uploadService.createSession({
      activityId: input.activityId,
      batchId: input.batchId,
      category: 'AUDIO',
      originalName: classified.originalName,
      mimeType,
      sizeBytes,
    }, key);
    sessionId = session.id || '';
    if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
    input.onProgress?.(45);
    const putTask = await putUploadObject({
      grant: session.grant,
      filePath: input.tempPath,
      mimeType,
    });
    input.onAbortReady?.(putTask.abort);
    try {
      await putTask.promise;
    } finally {
      input.onAbortReady?.(null);
    }
    input.onProgress?.(85);
    const completed = await uploadService.complete(session.id);
    if (!completed.fileId) throw new AppError('录音确认失败，请重试', 'AUDIO_FILE_INVALID');
    input.onProgress?.(100);
    return { fileId: completed.fileId, sessionId: session.id };
  } catch (error) {
    if (sessionId) {
      try {
        await uploadService.cancel(sessionId);
      } catch {
        // best-effort
      }
    }
    throw error;
  }
}
