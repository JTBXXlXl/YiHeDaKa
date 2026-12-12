const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildCommentThreads,
  canComposeInteraction,
  interactionUiCopy,
  mapInteractionError,
} = require('../.test-build/services/checkin-interactions.js');
const { interactionCopy } = require('../.test-build/services/activities.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M6-FE-03 interaction helpers', () => {
  it('gates compose by interactionEnabled default true', () => {
    assert.equal(canComposeInteraction(undefined), true);
    assert.equal(canComposeInteraction(true), true);
    assert.equal(canComposeInteraction(false), false);
  });

  it('assembles two-level threads and flattens deeper replies under root', () => {
    const threads = buildCommentThreads(
      [
        {
          id: 'r1',
          authorId: 'u1',
          content: '根',
          createdAt: '2026-11-19T10:00:00.000Z',
          files: [
            {
              id: 'f1',
              originalName: 'shot.png',
              mimeType: 'image/png',
              sizeBytes: 100,
              category: 'IMAGE',
              status: 'READY',
            },
          ],
        },
        {
          id: 'a1',
          authorId: 'u2',
          content: '回复1',
          createdAt: '2026-11-19T10:01:00.000Z',
          parentId: 'r1',
          rootId: 'r1',
        },
        {
          id: 'a2',
          authorId: 'u3',
          content: '回复回复仍二级',
          createdAt: '2026-11-19T10:02:00.000Z',
          parentId: 'a1',
          rootId: 'r1',
        },
        { id: 'r0', authorId: 'u4', content: '更新根', createdAt: '2026-11-19T11:00:00.000Z' },
      ],
      { currentUserId: 'u1', canModerate: false },
    );
    assert.equal(threads.length, 2);
    assert.equal(threads[0].id, 'r0');
    assert.equal(threads[1].id, 'r1');
    assert.equal(threads[1].replies.length, 2);
    assert.equal(threads[1].replies[0].id, 'a1');
    assert.equal(threads[1].replies[1].id, 'a2');
    assert.equal(threads[1].hasMedia, true);
    assert.equal(threads[1].imageFiles.length, 1);
  });

  it('maps closed-interaction and keeps R9 copy', () => {
    assert.equal(interactionCopy.switchLabel, '允许成员互动');
    assert.match(interactionCopy.switchHelp, /圈主点评不受影响/);
    assert.equal(interactionUiCopy.closed, '圈主已关闭互动');
    assert.equal(
      mapInteractionError(new AppError('圈主已关闭互动', 'FORBIDDEN')),
      '圈主已关闭互动',
    );
  });
});
