import { UploadCategory } from '@prisma/client';
import {
  assertCheckinContent,
  type CheckinContentRule,
} from '../src/modules/checkin/checkin-content.policy';

const base = (): CheckinContentRule => ({
  text: { enabled: true, required: false, maxLength: 5000 },
  image: { enabled: false, required: false, maxCount: 9 },
  file: { enabled: false, required: false, maxCount: 5 },
  video: { enabled: false, required: false, maxCount: 1 },
  location: { enabled: false, required: false },
  minimumContentTypes: 1,
});

function expectContentError(validate: () => void, expected: { message: string; code?: string }) {
  let error: unknown;
  try {
    validate();
  } catch (caught) {
    error = caught;
  }
  expect(error).toMatchObject(expected);
}

describe('checkin content rule boundaries', () => {
  it('rejects location when the activity did not enable it', () => {
    expectContentError(() => assertCheckinContent(base(), '有文字', true, []), {
      message: '活动未启用位置',
    });
  });

  it('rejects video attachments when video is disabled', () => {
    expectContentError(
      () => assertCheckinContent(base(), '有文字', false, [{ category: UploadCategory.VIDEO }]),
      { message: '附件不符合活动规则' },
    );
  });

  it('rejects empty submissions below minimumContentTypes', () => {
    expectContentError(() => assertCheckinContent(base(), null, false, []), {
      message: '打卡内容不足',
    });
  });

  it('rejects text-only when minimumContentTypes requires two kinds (B4-17)', () => {
    const rule = base();
    rule.image.enabled = true;
    rule.minimumContentTypes = 2;
    expectContentError(() => assertCheckinContent(rule, '只有文字', false, []), {
      code: 'VALIDATION_FAILED',
      message: '打卡内容不足',
    });
    expect(() =>
      assertCheckinContent(rule, '文字加图', false, [{ category: UploadCategory.IMAGE }]),
    ).not.toThrow();
  });

  it('rejects missing required text', () => {
    const rule = base();
    rule.text.required = true;
    expectContentError(() => assertCheckinContent(rule, null, false, []), {
      message: '缺少必填文字',
    });
  });
});
