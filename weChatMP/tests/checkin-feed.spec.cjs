const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  feedEmptyCopy,
  viewOthersClosedHint,
  mediaTypeLabels,
  interactionCountLabel,
  toFeedItemView,
  mergeFeedPages,
  mapFeedError,
  mapPlayError,
} = require('../.test-build/services/checkin-feed.js');
const { AppError } = require('../.test-build/services/http.js');

describe('checkin-feed helpers (M13-FE-02)', () => {
  it('provides empty copy for today and feed tabs', () => {
    assert.equal(feedEmptyCopy('today'), '今天还没有打卡');
    assert.equal(feedEmptyCopy('feed'), '还没有动态');
  });

  it('shows closed mutual-view hint only for group tasks with switch off', () => {
    assert.equal(
      viewOthersClosedHint({ isGroupActivity: true, allowViewOthers: false }),
      '圈主已关闭成员互看',
    );
    assert.equal(viewOthersClosedHint({ isGroupActivity: true, allowViewOthers: true }), '');
    assert.equal(viewOthersClosedHint({ isGroupActivity: false, allowViewOthers: false }), '');
  });

  it('maps media categories to Chinese labels without duplicates', () => {
    assert.deepEqual(mediaTypeLabels(['IMAGE', 'AUDIO', 'image', 'VIDEO', 'FILE']), [
      '图片',
      '录音',
      '视频',
      '文件',
    ]);
    assert.deepEqual(mediaTypeLabels([]), []);
  });

  it('formats interaction counts for read-only display', () => {
    assert.equal(interactionCountLabel(2, 3), '赞 2 · 评 3');
    assert.equal(interactionCountLabel(undefined, null), '赞 0 · 评 0');
  });

  it('normalizes feed item view fields and placeholders', () => {
    const view = toFeedItemView({
      id: 's1',
      userId: 'u1',
      nickname: null,
      avatarUrl: null,
      title: '',
      summaryText: '摘要',
      mediaTypes: ['AUDIO'],
      targetDate: '2026-11-18',
      submittedAt: '2026-11-18T01:00:00.000Z',
      relativeTime: '刚刚',
      likeCount: 1,
      commentCount: 0,
    });
    assert.equal(view.displayName, '学员');
    assert.equal(view.title, '打卡');
    assert.equal(view.hasAudio, true);
    assert.equal(view.hasVideo, false);
    assert.equal(view.interactionLabel, '赞 1 · 评 0');
    assert.equal(view.avatarSrc, '');
    assert.equal(view.avatarInitial, '学');
  });

  it('merges pages without duplicating ids', () => {
    const first = toFeedItemView({
      id: 'a',
      userId: 'u',
      nickname: 'A',
      avatarUrl: '',
      title: '一',
      summaryText: '',
      mediaTypes: [],
      targetDate: '2026-11-18',
      submittedAt: '2026-11-18T01:00:00.000Z',
      relativeTime: '1分钟前',
      likeCount: 0,
      commentCount: 0,
    });
    const merged = mergeFeedPages(
      [first],
      [
        {
          id: 'a',
          userId: 'u',
          nickname: 'A',
          avatarUrl: '',
          title: '一',
          summaryText: '',
          mediaTypes: [],
          targetDate: '2026-11-18',
          submittedAt: '2026-11-18T01:00:00.000Z',
          relativeTime: '1分钟前',
          likeCount: 0,
          commentCount: 0,
        },
        {
          id: 'b',
          userId: 'u',
          nickname: 'B',
          avatarUrl: '',
          title: '二',
          summaryText: '',
          mediaTypes: [],
          targetDate: '2026-11-18',
          submittedAt: '2026-11-18T00:00:00.000Z',
          relativeTime: '2分钟前',
          likeCount: 0,
          commentCount: 0,
        },
      ],
      2,
    );
    assert.deepEqual(
      merged.map((row) => row.id),
      ['a', 'b'],
    );
  });

  it('maps feed and play errors for UI', () => {
    assert.equal(
      mapFeedError(new AppError('活动不存在', 'RESOURCE_NOT_FOUND')),
      '暂无权限查看动态，或活动不存在',
    );
    assert.equal(mapPlayError(new AppError('forbidden', 'FORBIDDEN')), '暂时无法播放');
    assert.equal(mapPlayError(new Error('x')), '暂时无法播放');
  });
});
