import { HttpStatus } from '@nestjs/common';
import type { UploadCategory } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

interface ContentPart {
  enabled: boolean;
  required: boolean;
  maxLength?: number;
  maxCount?: number;
  minDurationMs?: number;
  maxDurationMs?: number;
}
export interface CheckinContentRule {
  text: ContentPart;
  image: ContentPart;
  file: ContentPart;
  video?: ContentPart;
  location?: ContentPart;
  audio?: ContentPart;
  minimumContentTypes: number;
}

const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

export function assertCheckinContent(
  content: CheckinContentRule,
  text: string | null,
  hasLocation: boolean,
  files: Array<{ category: UploadCategory; audioDurationMs?: number | null }>,
) {
  if (text && (!content.text.enabled || text.length > (content.text.maxLength ?? 5000)))
    throw invalid('文字不符合活动规则');
  if (!text && content.text.required) throw invalid('缺少必填文字');
  if (hasLocation && !content.location?.enabled) throw invalid('活动未启用位置');
  if (!hasLocation && content.location?.required) throw invalid('缺少必填位置');
  const counts = {
    image: files.filter((item) => item.category === 'IMAGE').length,
    video: files.filter((item) => item.category === 'VIDEO').length,
    audio: files.filter((item) => item.category === 'AUDIO').length,
    file: files.filter((item) => item.category === 'DOCUMENT' || item.category === 'ARCHIVE')
      .length,
  };
  for (const kind of ['image', 'video', 'file'] as const) {
    const part = content[kind];
    if (counts[kind] && (!part?.enabled || counts[kind] > (part.maxCount ?? 0)))
      throw invalid('附件不符合活动规则');
    if (!counts[kind] && part?.required) throw invalid('缺少必填附件');
  }
  if (!counts.audio && content.audio?.required)
    throw new AppException(ErrorCode.AUDIO_REQUIRED, '请完成录音后再提交', HttpStatus.BAD_REQUEST);
  if (counts.audio && (!content.audio?.enabled || counts.audio > (content.audio.maxCount ?? 1)))
    throw new AppException(
      ErrorCode.AUDIO_FILE_INVALID,
      '录音无效或未上传完成，请重录后再试',
      HttpStatus.CONFLICT,
    );
  for (const audio of files.filter((item) => item.category === 'AUDIO')) {
    if (
      !Number.isInteger(audio.audioDurationMs) ||
      !audio.audioDurationMs ||
      audio.audioDurationMs > 600000
    )
      throw new AppException(
        ErrorCode.AUDIO_FILE_INVALID,
        '录音无效或未上传完成，请重录后再试',
        HttpStatus.CONFLICT,
      );
    if (
      audio.audioDurationMs < (content.audio?.minDurationMs ?? 3000) ||
      audio.audioDurationMs > (content.audio?.maxDurationMs ?? 600000)
    )
      throw new AppException(
        ErrorCode.AUDIO_DURATION_OUT_OF_RANGE,
        '录音时长不符合活动要求，请按提示重录后提交',
        HttpStatus.BAD_REQUEST,
      );
  }
  const present =
    Number(Boolean(text)) +
    Number(counts.image > 0) +
    Number(counts.video > 0) +
    Number(counts.audio > 0) +
    Number(counts.file > 0) +
    Number(hasLocation);
  if (present < content.minimumContentTypes || present === 0) throw invalid('打卡内容不足');
}
