import { UploadCategory } from '@prisma/client';
import { assertCheckinBook } from '../src/modules/checkin/checkin-book.policy';
import type { Prisma } from '@prisma/client';
import {
  assertCheckinContent,
  type CheckinContentRule,
} from '../src/modules/checkin/checkin-content.policy';

const rule: CheckinContentRule = {
  text: { enabled: false, required: false },
  image: { enabled: false, required: false },
  file: { enabled: false, required: false },
  audio: { enabled: true, required: true, maxCount: 1, minDurationMs: 3000, maxDurationMs: 600000 },
  minimumContentTypes: 1,
};

const expectCode = (action: () => void, code: string): void => {
  let thrown: unknown;
  try {
    action();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject({ code });
};

describe('M9-BE-03 audio content rule', () => {
  it('does not require a book for a standalone group task with legacy bindings', async () => {
    const count = jest.fn();
    const tx = { activityBookBinding: { count } } as unknown as Prisma.TransactionClient;
    await expect(
      assertCheckinBook(tx, 'activity-id', 'group-id', 'user-id', null, true),
    ).resolves.toBeNull();
    expect(count).not.toHaveBeenCalled();
  });

  it('rejects malformed book IDs before PostgreSQL UUID casting', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const queryRaw = jest.fn();
    const tx = {
      activityBookBinding: { count },
      $queryRaw: queryRaw,
    } as unknown as Prisma.TransactionClient;
    await expect(
      assertCheckinBook(tx, 'activity-id', null, 'user-id', '------------------------------------'),
    ).rejects.toMatchObject({ code: 'BOOK_NOT_IN_ACTIVITY' });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('requires audio and counts it as one content type', () => {
    expectCode(() => assertCheckinContent(rule, null, false, []), 'AUDIO_REQUIRED');
    expect(() =>
      assertCheckinContent(rule, null, false, [
        { category: UploadCategory.AUDIO, audioDurationMs: 3000 },
      ]),
    ).not.toThrow();
  });

  it('rejects invalid, out of range, duplicate and disabled audio', () => {
    expectCode(
      () =>
        assertCheckinContent(rule, null, false, [
          { category: UploadCategory.AUDIO, audioDurationMs: null },
        ]),
      'AUDIO_FILE_INVALID',
    );
    expectCode(
      () =>
        assertCheckinContent(rule, null, false, [
          { category: UploadCategory.AUDIO, audioDurationMs: 2999 },
        ]),
      'AUDIO_DURATION_OUT_OF_RANGE',
    );
    expectCode(
      () =>
        assertCheckinContent(rule, null, false, [
          { category: UploadCategory.AUDIO, audioDurationMs: 3000 },
          { category: UploadCategory.AUDIO, audioDurationMs: 3000 },
        ]),
      'AUDIO_FILE_INVALID',
    );
    expectCode(
      () =>
        assertCheckinContent(
          { ...rule, audio: { ...rule.audio!, enabled: false, required: false } },
          null,
          false,
          [{ category: UploadCategory.AUDIO, audioDurationMs: 3000 }],
        ),
      'AUDIO_FILE_INVALID',
    );
  });
});
