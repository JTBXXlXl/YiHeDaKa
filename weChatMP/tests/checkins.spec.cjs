const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  canDeleteCheckin,
  canEditCheckin,
  canRestoreCheckin,
  canVoidCheckin,
  checkinSuccessCopy,
  editWindowLabel,
  formatDurationMs,
  mapCheckinError,
  readContentRule,
  summarizeCheckinRules,
  validateCheckinDraft,
  validateCheckinTitle,
  displayCheckinTitle,
  validateVoidReason,
} = require('../.test-build/services/checkins.js');
const { AppError } = require('../.test-build/services/http.js');

function activity(overrides = {}) {
  return {
    id: 'act-1',
    type: 'CHECKIN',
    title: '每日阅读',
    status: 'PUBLISHED',
    capabilities: { canManage: false, canSubmit: true, canInvite: false, canViewProgress: false },
    rules: {
      frequencyType: 'DAILY',
      dailySubmissionLimit: 2,
      allowViewOthers: false,
      contentRule: {
        text: { enabled: true, required: true, maxLength: 5000 },
        image: { enabled: true, required: false, maxCount: 9 },
        file: { enabled: false, required: false, maxCount: 5 },
        video: { enabled: false, required: false, maxCount: 1 },
        location: { enabled: true, required: false },
        minimumContentTypes: 1,
      },
    },
    ...overrides,
  };
}

describe('M4-FE-01 checkin submit helpers', () => {
  it('reads optional video/location parts without widening old rules', () => {
    const legacy = activity({
      rules: {
        frequencyType: 'DAILY',
        dailySubmissionLimit: 1,
        allowViewOthers: false,
        contentRule: {
          text: { enabled: true, required: false, maxLength: 100 },
          image: { enabled: false, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          minimumContentTypes: 1,
        },
      },
    });
    const rule = readContentRule(legacy);
    assert.equal(rule.video, undefined);
    assert.equal(rule.location, undefined);
    assert.ok(summarizeCheckinRules(legacy).some((line) => line.includes('每日上限')));
  });

  it('requires diary title 1–40 chars for M13-FE-01', () => {
    assert.equal(validateCheckinTitle('今日阅读 20 分钟'), '');
    assert.equal(validateCheckinTitle(''), '请填写打卡标题');
    assert.equal(validateCheckinTitle('   '), '请填写打卡标题');
    assert.match(validateCheckinTitle('字'.repeat(41)), /最多 40/);
    assert.equal(displayCheckinTitle(null), '打卡');
    assert.equal(displayCheckinTitle('今日阅读'), '今日阅读');
  });

  it('blocks submit until required content and uploads are ready', () => {
    const base = {
      activity: activity(),
      title: '今日阅读',
      text: '',
      fileIds: [],
      imageCount: 0,
      fileCount: 0,
      videoCount: 0,
      attachmentsReady: true,
      videoReady: true,
      location: null,
      locationEnabled: true,
      locationRequired: false,
    };
    assert.equal(validateCheckinDraft({ ...base, title: '' }).ready, false);
    assert.equal(validateCheckinDraft(base).ready, false);
    assert.equal(validateCheckinDraft({ ...base, text: '今天读了十页' }).ready, true);
    assert.equal(
      validateCheckinDraft({
        ...base,
        text: '图文',
        imageCount: 1,
        fileIds: [],
      }).ready,
      false,
    );
    assert.equal(
      validateCheckinDraft({
        ...base,
        text: '图文',
        imageCount: 1,
        fileIds: ['file-1'],
      }).ready,
      true,
    );
  });

  it('maps daily limit and network errors for UI', () => {
    assert.equal(
      mapCheckinError(new AppError('今日打卡次数已达上限', 'CHECKIN_DAILY_LIMIT_REACHED')),
      '今日打卡次数已达上限',
    );
    assert.equal(mapCheckinError(new AppError('网络连接异常，请检查网络', 'NETWORK_ERROR')), '网络连接异常，请检查网络');
    assert.equal(
      mapCheckinError(new AppError('forbidden', 'ACTIVITY_MEMBERSHIP_REQUIRED')),
      '请先通过邀请加入本活动',
    );
  });

  it('blocks audio/book submit until recording uploaded and book selected', () => {
    const withAudio = activity({
      rules: {
        frequencyType: 'DAILY',
        dailySubmissionLimit: 1,
        allowViewOthers: false,
        contentRule: {
          text: { enabled: false, required: false, maxLength: 5000 },
          image: { enabled: false, required: false, maxCount: 9 },
          file: { enabled: false, required: false, maxCount: 5 },
          audio: { enabled: true, required: true, maxCount: 1, minDurationMs: 3000, maxDurationMs: 600000 },
          minimumContentTypes: 1,
        },
      },
    });
    const base = {
      activity: withAudio,
      title: '朗读打卡',
      text: '',
      fileIds: [],
      imageCount: 0,
      fileCount: 0,
      videoCount: 0,
      attachmentsReady: true,
      videoReady: true,
      location: null,
      locationEnabled: false,
      locationRequired: false,
      audioCount: 0,
      audioReady: true,
      audioDurationMs: 0,
      bookRequired: true,
      bookId: null,
    };
    assert.match(validateCheckinDraft(base).reason, /录音/);
    assert.match(
      validateCheckinDraft({
        ...base,
        audioCount: 1,
        audioReady: false,
        fileIds: ['audio-1'],
        bookId: 'book-1',
      }).reason,
      /处理中/,
    );
    assert.match(
      validateCheckinDraft({
        ...base,
        audioCount: 1,
        audioReady: true,
        audioDurationMs: 1000,
        fileIds: ['audio-1'],
        bookId: 'book-1',
      }).reason,
      /时长/,
    );
    assert.match(
      validateCheckinDraft({
        ...base,
        audioCount: 1,
        audioReady: true,
        audioDurationMs: 5000,
        fileIds: ['audio-1'],
        bookId: null,
      }).reason,
      /选择本书/,
    );
    assert.equal(
      validateCheckinDraft({
        ...base,
        audioCount: 1,
        audioReady: true,
        audioDurationMs: 5000,
        fileIds: ['audio-1'],
        bookId: 'book-1',
      }).ready,
      true,
    );
    assert.equal(formatDurationMs(65000), '1:05');
    assert.equal(checkinSuccessCopy({ bookTitle: '三体', hasAudio: true }).title, '本书打卡成功');
    assert.equal(
      checkinSuccessCopy({ bookTitle: '三体', hasAudio: true, isRepeatSameDay: true }).title,
      '提交成功',
    );
    assert.match(
      checkinSuccessCopy({ hasAudio: true, isRepeatSameDay: true }).subtitle,
      /完成日仍计 1 天/,
    );
    assert.equal(mapCheckinError(new AppError('x', 'AUDIO_REQUIRED')), '请完成录音后再提交');
    assert.equal(mapCheckinError(new AppError('x', 'BOOK_NOT_IN_ACTIVITY')), '该书不在本活动允许范围内，请重新选书');
    assert.ok(readContentRule(withAudio).audio?.enabled);
    assert.ok(summarizeCheckinRules(withAudio).some((line) => /录音/.test(line)));
  });

  it('gates edit/delete/restore/void by ownership, status and windows', () => {
    const now = Date.parse('2026-11-16T12:00:00+08:00');
    const base = {
      id: 'sub-1',
      activityId: 'act-1',
      versionId: 'ver-1',
      status: 'VALID',
      submittedAt: '2026-11-16T08:00:00+08:00',
      deletedAt: null,
      isOwner: true,
      isActivityOwner: false,
      versions: [],
      updatedAt: '2026-11-16T08:00:00+08:00',
    };
    assert.equal(canEditCheckin(base, now), true);
    assert.equal(canDeleteCheckin(base), true);
    assert.equal(canVoidCheckin(base), false);
    assert.equal(canEditCheckin({ ...base, submittedAt: '2026-11-14T08:00:00+08:00' }, now), false);
    assert.equal(canRestoreCheckin({ ...base, status: 'DELETED', deletedAt: '2026-11-15T08:00:00+08:00' }, now), true);
    assert.equal(canRestoreCheckin({ ...base, status: 'DELETED', deletedAt: '2026-11-01T08:00:00+08:00' }, now), false);
    assert.equal(canVoidCheckin({ ...base, isActivityOwner: true }), true);
    assert.equal(validateVoidReason(''), '请填写说明原因');
    assert.match(editWindowLabel(base, now), /时\d+分后不可编辑/);
  });
});
