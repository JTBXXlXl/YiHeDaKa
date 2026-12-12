let pending = null;

/** 临时文件只在当前小程序进程和本次页面跳转中传递。 */
export function putReadingAudioHandoff(audio) {
  pending = audio;
}

export function takeReadingAudioHandoff(bookId, activityId) {
  const audio = pending;
  pending = null;
  if (!audio || audio.bookId !== bookId || audio.activityId !== activityId) return null;
  if (!audio.tempPath || audio.durationMs <= 0) return null;
  return audio;
}

export function clearReadingAudioHandoff() {
  pending = null;
}
