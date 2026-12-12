const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  validateInteractionContent,
  splitInteractionMedia,
  canModerateInteractions,
  canInteractWithCheckin,
  likeButtonLabel,
  toInteractionItemViews,
  mapInteractionError,
} = require('../.test-build/services/checkin-interactions.js');
const { AppError } = require('../.test-build/services/http.js');

describe('checkin-interactions helpers (M13-FE-03)', () => {
  it('validates comment/review content 1–500 chars', () => {
    assert.equal(validateInteractionContent('你好'), '');
    assert.equal(validateInteractionContent(''), '请填写内容');
    assert.equal(validateInteractionContent('   '), '请填写内容');
    assert.match(validateInteractionContent('字'.repeat(501)), /最多 500/);
  });

  it('allows media-only compose and still caps text length', () => {
    assert.equal(validateInteractionContent('', { hasFiles: true }), '');
    assert.equal(validateInteractionContent('你好', { hasFiles: false }), '');
    assert.equal(validateInteractionContent('', { hasFiles: false }), '请填写内容或添加附件');
    assert.match(validateInteractionContent('字'.repeat(501), { hasFiles: true }), /最多 500/);
  });

  it('splits comment files into image / other / audio views', () => {
    const media = splitInteractionMedia({
      files: [
        {
          id: 'img1',
          originalName: 'a.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 2048,
          category: 'IMAGE',
          status: 'READY',
        },
        {
          id: 'doc1',
          originalName: 'note.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 4096,
          category: 'FILE',
          status: 'READY',
        },
        {
          id: 'aud1',
          originalName: 'voice.m4a',
          mimeType: 'audio/mp4',
          sizeBytes: 1024,
          category: 'AUDIO',
          status: 'READY',
          audioDurationMs: 3500,
        },
      ],
    });
    assert.equal(media.hasMedia, true);
    assert.equal(media.imageFiles.length, 1);
    assert.equal(media.otherFiles.length, 1);
    assert.equal(media.otherFiles[0].originalName, 'note.pdf');
    assert.equal(media.audioItem?.fileId, 'aud1');
    assert.equal(media.audioItem?.durationMs, 3500);
  });

  it('gates moderation to group OWNER/ADMIN only', () => {
    assert.equal(canModerateInteractions({ isGroupActivity: true, groupRole: 'OWNER' }), true);
    assert.equal(canModerateInteractions({ isGroupActivity: true, groupRole: 'ADMIN' }), true);
    assert.equal(canModerateInteractions({ isGroupActivity: true, groupRole: 'MEMBER' }), false);
    assert.equal(canModerateInteractions({ isGroupActivity: false, groupRole: 'OWNER' }), false);
  });

  it('allows interaction only for VALID submissions', () => {
    assert.equal(canInteractWithCheckin('VALID'), true);
    assert.equal(canInteractWithCheckin('DELETED'), false);
    assert.equal(canInteractWithCheckin('VOIDED'), false);
  });

  it('builds like labels and item delete flags', () => {
    assert.equal(likeButtonLabel(false, 2), '赞 2');
    assert.equal(likeButtonLabel(true, 3), '已赞 3');
    const views = toInteractionItemViews(
      [
        { id: 'c1', authorId: 'u1', content: '好', createdAt: '2026-11-18T01:00:00.000Z' },
        { id: 'c2', authorId: 'u2', content: '加油', createdAt: '2026-11-18T02:00:00.000Z' },
      ],
      { currentUserId: 'u1', canModerate: false },
    );
    assert.equal(views[0].authorLabel, '我');
    assert.equal(views[0].canDelete, true);
    assert.equal(views[1].canDelete, false);
    const moderated = toInteractionItemViews(
      [{ id: 'c2', authorId: 'u2', content: '加油', createdAt: '2026-11-18T02:00:00.000Z' }],
      { currentUserId: 'u1', canModerate: true },
    );
    assert.equal(moderated[0].canDelete, true);
  });

  it('maps interaction errors without false success', () => {
    assert.equal(
      mapInteractionError(new AppError('记录不存在', 'RESOURCE_NOT_FOUND')),
      '暂无权限或记录不可互动',
    );
    assert.equal(mapInteractionError(new AppError('冲突', 'CONFLICT')), '冲突');
    assert.equal(mapInteractionError(new Error('x')), '操作失败，请重试');
  });
});
