const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: () => '',
  setStorageSync: () => undefined,
  removeStorageSync: () => undefined,
  request: (input) => {
    calls.push(input);
    const ok = (data) =>
      input.success({
        statusCode: 200,
        header: {},
        data: { code: 'OK', message: 'success', data },
      });
    if (input.method === 'POST' && /\/books\/create$/.test(input.url)) {
      ok({
        id: 'book-group-1',
        title: '圈子书',
        author: null,
        isbn: null,
        coverFileId: null,
        coverUrl: null,
        contentFileId: null,
        contentText: null,
        source: 'USER_CREATED',
        status: 'ACTIVE',
        createdByUserId: 'user-1',
        createdAt: '2026-11-17T00:00:00.000Z',
        groupId: 'g1',
      });
      return;
    }
    if (input.method === 'POST' && /\/books$/.test(input.url)) {
      ok({
        id: 'book-1',
        title: '深入理解计算机系统',
        author: 'Randal',
        isbn: '9787111544937',
        coverFileId: null,
        coverUrl: null,
        contentFileId: null,
        contentText: null,
        source: 'USER_CREATED',
        status: 'ACTIVE',
        createdByUserId: 'user-1',
        createdAt: '2026-11-17T00:00:00.000Z',
      });
      return;
    }
    if (input.url.includes('/groups/') && input.url.includes('/books') && input.method === 'DELETE') {
      ok({ removed: true });
      return;
    }
    if (input.url.includes('/activities/') && input.url.includes('/books') && input.method === 'POST') {
      ok({
        id: 'book-1',
        title: '深入理解计算机系统',
        author: 'Randal',
        isbn: '9787111544937',
        coverFileId: null,
        coverUrl: null,
        contentFileId: null,
        contentText: null,
        source: 'USER_CREATED',
        status: 'ACTIVE',
        createdByUserId: 'user-1',
        createdAt: '2026-11-17T00:00:00.000Z',
      });
      return;
    }
    ok({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
  },
};

const {
  ACTIVITY_BOOK_BIND_LIMIT,
  bookCopy,
  bookService,
  bookSourceLabel,
  canAddGroupBook,
  canArchiveBook,
  canManageActivityBooks,
  canRemoveGroupBook,
  canRequestPublication,
  canViewActivityBooks,
  canViewGroupBookshelf,
  canWithdrawPublication,
  formatBookMeta,
  isGroupOwnedBook,
  isPublicDiscoverable,
  isSystemDocumentContent,
  mapBookError,
  mapBookPreviewError,
  mapPreviewPages,
  previewExpiresSoon,
  readerCopy,
  normalizeIsbn,
  publicationStatusLabel,
  publicDiscoverToBook,
  resolveBookBindingGate,
  shelfAdderUserId,
  BOOK_CONTENT_TEXT_MAX,
  resolveBookCoverUrl,
  validateCoverLocalFile,
  validateCreateBookInput,
} = require('../.test-build/services/books.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M9-FE-01 books contract helpers', () => {
  it('validates create book fields per PM-01', () => {
    assert.equal(validateCreateBookInput({ title: '  有效书名  ' }), '');
    assert.match(validateCreateBookInput({ title: '   ' }), /书名/);
    assert.match(validateCreateBookInput({ title: 'a'.repeat(101) }), /100/);
    assert.match(validateCreateBookInput({ title: '书', author: 'a'.repeat(101) }), /作者/);
    assert.match(validateCreateBookInput({ title: '书', isbn: 'abc' }), /ISBN/);
    assert.match(validateCreateBookInput({ title: '书', isbn: '12345' }), /ISBN/);
    assert.equal(validateCreateBookInput({ title: '书', isbn: '978-7-111-54493-7' }), '');
    assert.equal(normalizeIsbn('978-7-111-54493-7'), '9787111544937');
    assert.equal(validateCreateBookInput({ title: '书', contentText: '正文' }), '');
    assert.match(validateCreateBookInput({ title: '书', contentText: '   ' }), /内容不能为空/);
    assert.match(
      validateCreateBookInput({ title: '书', contentText: 'a'.repeat(BOOK_CONTENT_TEXT_MAX + 1) }),
      /100000/,
    );
    assert.equal(
      validateCreateBookInput({ title: '书', contentFileId: '11111111-1111-1111-1111-111111111111' }),
      '',
    );
    assert.match(
      validateCreateBookInput({
        title: '书',
        contentText: '正文',
        contentFileId: '11111111-1111-1111-1111-111111111111',
      }),
      /不能同时/,
    );
    assert.equal(validateCoverLocalFile({ path: '/tmp/a.png', sizeBytes: 1024 }), '');
    assert.match(validateCoverLocalFile({ path: '/tmp/a.gif', sizeBytes: 1024 }), /PNG/);
    assert.match(validateCoverLocalFile({ path: '/tmp/a.png', sizeBytes: 11 * 1024 * 1024 }), /10/);
    assert.match(
      validateCreateBookInput({
        title: '书',
        coverFileId: '11111111-1111-1111-1111-111111111111',
        coverFilePath: '/tmp/a.png',
      }),
      /封面/,
    );
    assert.match(resolveBookCoverUrl('/api/v1/books/b1/cover'), /\/api\/v1\/books\/b1\/cover$/);
  });

  it('gates shelf and activity bind permissions by role and status', () => {
    assert.equal(canViewGroupBookshelf({ myRole: 'MEMBER', status: 'ACTIVE' }), true);
    assert.equal(canAddGroupBook({ myRole: 'MEMBER', status: 'ACTIVE' }), true);
    assert.equal(canViewGroupBookshelf({ myRole: 'MEMBER', status: 'DISSOLVED' }), false);
    assert.equal(canViewGroupBookshelf({ status: 'ACTIVE' }), false);
    assert.equal(
      canViewGroupBookshelf({ myRole: 'MEMBER', status: 'ACTIVE', myMemberStatus: 'DISABLED' }),
      false,
    );

    assert.equal(shelfAdderUserId({ createdByUserId: 'c1', addedByUserId: 'a1' }), 'a1');
    assert.equal(shelfAdderUserId({ createdByUserId: 'c1' }), 'c1');
    assert.equal(
      canRemoveGroupBook(
        { myRole: 'MEMBER', status: 'ACTIVE' },
        { createdByUserId: 'c1', addedByUserId: 'u1' },
        'u1',
      ),
      true,
    );
    assert.equal(
      canRemoveGroupBook(
        { myRole: 'MEMBER', status: 'ACTIVE' },
        { createdByUserId: 'u1', addedByUserId: 'u2' },
        'u1',
      ),
      false,
    );
    assert.equal(
      canRemoveGroupBook({ myRole: 'MEMBER', status: 'ACTIVE' }, { createdByUserId: 'u1' }, 'u1'),
      true,
    );
    assert.equal(
      canRemoveGroupBook({ myRole: 'ADMIN', status: 'ACTIVE' }, { createdByUserId: 'u2' }, 'u1'),
      true,
    );
    assert.equal(canArchiveBook({ createdByUserId: 'u1', status: 'ACTIVE' }, 'u1'), true);
    assert.equal(canArchiveBook({ createdByUserId: 'u1', status: 'ARCHIVED' }, 'u1'), false);
    assert.equal(canArchiveBook({ createdByUserId: 'u2', status: 'ACTIVE' }, 'u1'), false);

    const checkin = {
      type: 'CHECKIN',
      status: 'PUBLISHED',
      capabilities: { canManage: true, canSubmit: true, canInvite: false, canViewProgress: false },
    };
    assert.equal(canViewActivityBooks(checkin), true);
    assert.equal(canManageActivityBooks(checkin), true);
    assert.equal(canManageActivityBooks({ ...checkin, status: 'ENDED' }), false);
    assert.equal(
      canManageActivityBooks({
        ...checkin,
        capabilities: { ...checkin.capabilities, canManage: false },
      }),
      false,
    );
    assert.equal(canViewActivityBooks({ type: 'SIGNIN' }), false);
    assert.equal(ACTIVITY_BOOK_BIND_LIMIT, 50);
    assert.match(bookCopy.emptyShelf, /空/);
    assert.match(bookCopy.unbindConfirm, /解绑/);
  });

  it('resolves book binding gate from ACTIVE bindings only', () => {
    assert.deepEqual(
      resolveBookBindingGate({
        items: [
          { status: 'ACTIVE' },
          { status: 'ARCHIVED' },
        ],
        total: 2,
      }),
      { activeCount: 1, bookRequired: true },
    );
    assert.deepEqual(
      resolveBookBindingGate({
        items: [{ status: 'ARCHIVED' }, { status: 'ARCHIVED' }],
        total: 2,
      }),
      { activeCount: 0, bookRequired: false },
    );
    assert.deepEqual(resolveBookBindingGate({ items: [], total: 0 }), {
      activeCount: 0,
      bookRequired: false,
    });
    assert.deepEqual(resolveBookBindingGate({ items: [], total: 3 }), {
      activeCount: 0,
      bookRequired: true,
    });
  });

  it('formats meta and maps API errors', () => {
    assert.equal(formatBookMeta({ author: '张三', isbn: null, status: 'ACTIVE' }), '张三');
    assert.match(formatBookMeta({ author: null, isbn: '123', status: 'ARCHIVED' }), /归档/);
    assert.match(mapBookError(new AppError('x', 'FORBIDDEN')), /无权/);
    assert.match(mapBookError(new AppError('x', 'RESOURCE_NOT_FOUND')), /无权访问|不存在/);
    assert.match(mapBookError(new AppError('x', 'CONFLICT')), /状态/);
  });

  it('detects document types for M9-READ same-screen preview', () => {
    assert.equal(isSystemDocumentContent({ mimeType: 'application/pdf', originalName: 'a.pdf' }), true);
    assert.equal(
      isSystemDocumentContent({
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        originalName: 'a.docx',
      }),
      true,
    );
    assert.equal(isSystemDocumentContent({ mimeType: 'application/msword', originalName: 'a.doc' }), true);
    assert.equal(isSystemDocumentContent({ mimeType: 'image/jpeg', originalName: 'a.jpg' }), false);
    assert.equal(isSystemDocumentContent({ mimeType: 'text/plain', originalName: 'a.txt' }), false);
    assert.equal(isSystemDocumentContent(null), false);
    assert.match(readerCopy.emptyContent, /暂无正文/);
    assert.match(readerCopy.systemDocFallbackHint, /系统查看器/);
    assert.match(readerCopy.openSystemViewer, /系统查看器/);
    assert.match(readerCopy.openDocInterruptConfirm, /中断当前录音/);
    assert.match(mapBookPreviewError(new AppError('x', 'PREVIEW_UNAVAILABLE')), /预览暂不可用/);
    const mapped = mapPreviewPages({
      pageCount: 1,
      truncated: false,
      mimeType: 'application/pdf',
      originalName: 'a.pdf',
      pages: [{ page: 1, url: '/api/v1/files/local/x?token=y', expiresAt: '2099-01-01T00:00:00.000Z' }],
    });
    assert.equal(mapped.length, 1);
    assert.match(mapped[0].url, /^https?:\/\//);
    assert.equal(previewExpiresSoon(mapped, 5_000), false);
    assert.equal(
      previewExpiresSoon([{ expiresAt: new Date(Date.now() - 1_000).toISOString() }], 5_000),
      true,
    );
  });

  it('labels three sources and publication gates per M9-BE-05', () => {
    assert.equal(bookSourceLabel({ source: 'CATALOG' }), bookCopy.sourceCatalog);
    assert.equal(
      bookSourceLabel({ source: 'USER_CREATED' }, { currentUserId: 'u1', createdByUserId: 'u1' }),
      bookCopy.sourceMine,
    );
    assert.equal(
      bookSourceLabel({ source: 'USER_CREATED' }, { currentUserId: 'u1', createdByUserId: 'u2' }),
      bookCopy.sourcePublic,
    );
    assert.equal(
      publicationStatusLabel({
        source: 'USER_CREATED',
        status: 'ACTIVE',
        visibility: 'PRIVATE',
        reviewStatus: 'PENDING',
      }),
      bookCopy.publicationPending,
    );
    assert.equal(
      isPublicDiscoverable({
        status: 'ACTIVE',
        visibility: 'PUBLIC',
        reviewStatus: 'APPROVED',
      }),
      true,
    );
    assert.equal(
      isPublicDiscoverable({
        status: 'ACTIVE',
        visibility: 'PRIVATE',
        reviewStatus: 'PENDING',
      }),
      false,
    );

    const mine = {
      source: 'USER_CREATED',
      status: 'ACTIVE',
      groupId: null,
      createdByUserId: 'u1',
      visibility: 'PRIVATE',
      reviewStatus: 'NONE',
    };
    assert.equal(canRequestPublication(mine, 'u1'), true);
    assert.equal(canRequestPublication({ ...mine, reviewStatus: 'PENDING' }, 'u1'), false);
    assert.equal(canWithdrawPublication({ ...mine, reviewStatus: 'PENDING' }, 'u1'), true);
    assert.equal(canWithdrawPublication({ ...mine, reviewStatus: 'APPROVED', visibility: 'PUBLIC' }, 'u1'), true);
    assert.equal(canRequestPublication({ ...mine, status: 'ARCHIVED' }, 'u1'), false);
    assert.equal(canRequestPublication({ ...mine, source: 'CATALOG' }, 'u1'), false);
    assert.equal(canRequestPublication({ ...mine, groupId: 'g1' }, 'u1'), false);
    assert.equal(canRequestPublication(mine, 'u2'), false);

    const discovered = publicDiscoverToBook({
      id: 'b-public',
      title: '开放阅读',
      author: null,
      isbn: null,
      source: 'USER_CREATED',
      createdAt: '2026-11-17T00:00:00.000Z',
    });
    assert.equal(discovered.visibility, 'PUBLIC');
    assert.equal(discovered.reviewStatus, 'APPROVED');
    assert.match(
      formatBookMeta(discovered, { includeSource: true, currentUserId: 'u1' }),
      /公开/,
    );
  });

  it('calls book APIs with idempotency and paths from contract', async () => {
    calls.length = 0;
    await bookService.create({ title: '深入理解计算机系统', author: 'Randal', isbn: '9787111544937' }, 'book-create-abcdef12');
    assert.equal(calls[0].method, 'POST');
    assert.ok(calls[0].url.endsWith('/books'));
    assert.equal(calls[0].header['Idempotency-Key'], 'book-create-abcdef12');

    await bookService.createInGroup('g1', { title: '圈子书' }, 'book-group-abcdef12');
    assert.equal(calls[1].method, 'POST');
    assert.ok(calls[1].url.includes('/groups/g1/books/create'));
    assert.equal(calls[1].header['Idempotency-Key'], 'book-group-abcdef12');
    assert.equal(isGroupOwnedBook({ groupId: 'g1' }), true);
    assert.equal(isGroupOwnedBook({ groupId: null }), false);
    assert.match(bookCopy.groupScopeHint, /圈子/);
    assert.match(bookCopy.personalScopeHint, /个人/);

    await bookService.listMine(2, 20, '系统');
    assert.ok(calls[2].url.includes('/books?'));
    assert.ok(calls[2].url.includes('page=2'));
    assert.ok(calls[2].url.includes('title='));

    await bookService.listGroup('g1', 1);
    assert.ok(calls[3].url.includes('/groups/g1/books?'));

    await bookService.addToGroup('g1', 'book-1');
    assert.equal(calls[4].method, 'POST');
    assert.deepEqual(calls[4].data, { bookId: 'book-1' });

    await bookService.removeFromGroup('g1', 'book-1');
    assert.equal(calls[5].method, 'DELETE');

    await bookService.listActivity('a1');
    assert.ok(calls[6].url.includes('/activities/a1/books?'));

    await bookService.bindActivity('a1', 'book-1');
    assert.equal(calls[7].method, 'POST');
    assert.deepEqual(calls[7].data, { bookId: 'book-1' });

    await bookService.unbindActivity('a1', 'book-1');
    assert.equal(calls[8].method, 'DELETE');

    await bookService.listPublicDiscover(1, 20, '开放');
    assert.ok(calls[9].url.includes('/books/discover/public?'));
    assert.ok(calls[9].url.includes('title='));

    await bookService.requestPublication('book-1');
    assert.equal(calls[10].method, 'POST');
    assert.ok(calls[10].url.endsWith('/books/book-1/publication-request'));

    await bookService.withdrawPublication('book-1');
    assert.equal(calls[11].method, 'POST');
    assert.ok(calls[11].url.endsWith('/books/book-1/withdraw-publication'));
  });
});
