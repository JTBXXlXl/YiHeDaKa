export interface ReadingAudioHandoff {
  bookId: string;
  activityId: string;
  tempPath: string;
  durationMs: number;
}

let pending: ReadingAudioHandoff | null = null;

/** 临时文件只在当前小程序进程和本次页面跳转中传递。 */
export function putReadingAudioHandoff(audio: ReadingAudioHandoff): void {
  pending = audio;
}

export function takeReadingAudioHandoff(bookId: string, activityId: string): ReadingAudioHandoff | null {
  const audio = pending;
  pending = null;
  if (!audio || audio.bookId !== bookId || audio.activityId !== activityId) return null;
  if (!audio.tempPath || audio.durationMs <= 0) return null;
  return audio;
}

export function clearReadingAudioHandoff(): void {
  pending = null;
}
