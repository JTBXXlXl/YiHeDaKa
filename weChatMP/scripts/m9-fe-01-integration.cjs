/**
 * M9-FE-01 书本/书架/活动绑书本机接口联调。
 * 对齐 services/books.ts 与 backend/docs/archive/retired/book-contract.md。
 * 用法：node scripts/m9-fe-01-integration.cjs
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
  checkinRules,
  isoIn,
} = require('./lib/m2-integration-common.cjs');

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m9fe01-owner'));
    member = await login(uid('m9fe01-member'));
    outsider = await login(uid('m9fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let bookA = '';
  let bookB = '';

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-g') },
      body: {
        name: 'M9FE01共读圈',
        description: 'book shelf',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `create group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;

    const join = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(join.json) || join.status === 200 || join.status === 201, `join: ${JSON.stringify(join.json)}`);
    r.pass('group-ready', groupId);
  } catch (error) {
    r.fail('group-ready', error.message);
    process.exit(r.print('M9-FE-01') ? 0 : 1);
  }

  try {
    const keyA = idem('m9fe01-ba');
    const createA = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': keyA },
      body: { title: '书本甲', author: '作者甲' },
    });
    assert(createA.status === 201 || createA.status === 200, `createA status ${createA.status}`);
    assert(okEnvelope(createA.json), `createA: ${JSON.stringify(createA.json)}`);
    bookA = createA.json.data.id;

    const replay = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': keyA },
      body: { title: '书本甲', author: '作者甲' },
    });
    assert(okEnvelope(replay.json), `idempotent create: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === bookA, 'same idempotency key returns same book');

    const createB = await api('/books', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-bb') },
      body: { title: '书本乙', isbn: '9787111544937' },
    });
    assert(okEnvelope(createB.json), `createB: ${JSON.stringify(createB.json)}`);
    bookB = createB.json.data.id;

    const badIsbn = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-bad') },
      body: { title: '坏ISBN', isbn: '123' },
    });
    assert(badIsbn.status === 400 || badIsbn.json.code === 'VALIDATION_FAILED', 'bad isbn rejected');

    const withText = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-bt') },
      body: { title: '带正文的书', contentText: '第一章 开篇' },
    });
    assert(okEnvelope(withText.json), `contentText create: ${JSON.stringify(withText.json)}`);
    assert(withText.json.data.contentText === '第一章 开篇', 'contentText echoed');
    assert(withText.json.data.coverUrl == null, 'coverUrl null without cover');

    const bothContent = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-both') },
      body: {
        title: '双内容',
        contentText: '文本',
        contentFileId: '11111111-1111-4111-8111-111111111111',
      },
    });
    assert(
      bothContent.status === 400 || bothContent.json.code === 'VALIDATION_FAILED',
      'contentFileId+contentText rejected',
    );
    r.pass('book-create', `${bookA},${bookB},text`);
  } catch (error) {
    r.fail('book-create', error.message);
  }

  try {
    const createdInGroup = await api(`/groups/${groupId}/books/create`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-gcreate') },
      body: { title: '圈内新建书', author: '成员' },
    });
    assert(
      createdInGroup.status === 201 || createdInGroup.status === 200,
      `group create status ${createdInGroup.status}`,
    );
    assert(okEnvelope(createdInGroup.json), `group create: ${JSON.stringify(createdInGroup.json)}`);
    assert(createdInGroup.json.data.groupId === groupId, `groupId=${createdInGroup.json.data.groupId}`);
    const groupCreatedId = createdInGroup.json.data.id;

    const listAfterCreate = await api(`/groups/${groupId}/books?page=1&pageSize=50`, {
      token: member.accessToken,
    });
    assert(okEnvelope(listAfterCreate.json), `list after create: ${JSON.stringify(listAfterCreate.json)}`);
    assert(
      (listAfterCreate.json.data.items || []).some((row) => row.id === groupCreatedId),
      'createInGroup must auto-shelf',
    );

    const outsiderCreate = await api(`/groups/${groupId}/books/create`, {
      method: 'POST',
      token: outsider.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-gout') },
      body: { title: '非成员建书' },
    });
    assert(
      outsiderCreate.status === 403 ||
        outsiderCreate.status === 404 ||
        outsiderCreate.json.code === 'FORBIDDEN' ||
        outsiderCreate.json.code === 'RESOURCE_NOT_FOUND',
      `outsider create: ${JSON.stringify(outsiderCreate.json)}`,
    );

    const add1 = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId: bookA },
    });
    assert(okEnvelope(add1.json), `add1: ${JSON.stringify(add1.json)}`);
    const add1Again = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId: bookA },
    });
    assert(okEnvelope(add1Again.json), `add1Again: ${JSON.stringify(add1Again.json)}`);
    assert(add1Again.json.data.id === bookA, 'idempotent shelf add');

    const add2 = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: member.accessToken,
      body: { bookId: bookB },
    });
    assert(okEnvelope(add2.json), `add2: ${JSON.stringify(add2.json)}`);

    const list = await api(`/groups/${groupId}/books?page=1&pageSize=20`, { token: member.accessToken });
    assert(okEnvelope(list.json), `list shelf: ${JSON.stringify(list.json)}`);
    assert(list.json.data.total >= 3, 'shelf has personal + group-created books');

    const emptyOut = await api(`/groups/${groupId}/books?page=1&pageSize=20`, { token: outsider.accessToken });
    assert(
      emptyOut.status === 404 || emptyOut.json.code === 'RESOURCE_NOT_FOUND',
      `outsider shelf denied: ${JSON.stringify(emptyOut.json)}`,
    );
    r.pass('group-shelf', `total=${list.json.data.total} created=${groupCreatedId}`);
  } catch (error) {
    r.fail('group-shelf', error.message);
  }

  try {
    const bookUpload = await api('/uploads/sessions', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-bup') },
      body: {
        batchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        category: 'DOCUMENT',
        originalName: 'sample.txt',
        mimeType: 'text/plain',
        sizeBytes: 12,
      },
    });
    assert(
      bookUpload.status === 201 || bookUpload.status === 200,
      `book upload session status ${bookUpload.status} ${JSON.stringify(bookUpload.json)}`,
    );
    assert(okEnvelope(bookUpload.json), `book upload: ${JSON.stringify(bookUpload.json)}`);
    assert(bookUpload.json.data.id, 'session id required');
    r.pass('book-upload-without-activity', bookUpload.json.data.id);
  } catch (error) {
    r.fail('book-upload-without-activity', error.message);
  }

  try {
    const memberRemoveOwnerBook = await api(`/groups/${groupId}/books/${bookA}`, {
      method: 'DELETE',
      token: member.accessToken,
    });
    assert(
      memberRemoveOwnerBook.status === 403 || memberRemoveOwnerBook.json.code === 'FORBIDDEN',
      `member cannot remove others: ${JSON.stringify(memberRemoveOwnerBook.json)}`,
    );

    const ownerRemoveMemberBook = await api(`/groups/${groupId}/books/${bookB}`, {
      method: 'DELETE',
      token: owner.accessToken,
    });
    assert(okEnvelope(ownerRemoveMemberBook.json), `owner remove: ${JSON.stringify(ownerRemoveMemberBook.json)}`);
    r.pass('shelf-remove-acl', 'member forbidden / owner ok');
  } catch (error) {
    r.fail('shelf-remove-acl', error.message);
  }

  try {
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M9FE01绑书活动',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;

    const bind = await api(`/activities/${activityId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId: bookA },
    });
    assert(okEnvelope(bind.json), `bind: ${JSON.stringify(bind.json)}`);
    const bindAgain = await api(`/activities/${activityId}/books`, {
      method: 'POST',
      token: owner.accessToken,
      body: { bookId: bookA },
    });
    assert(okEnvelope(bindAgain.json), `bind idempotent: ${JSON.stringify(bindAgain.json)}`);

    const memberBind = await api(`/activities/${activityId}/books`, {
      method: 'POST',
      token: member.accessToken,
      body: { bookId: bookB },
    });
    assert(
      memberBind.status === 403 ||
        memberBind.status === 404 ||
        memberBind.json.code === 'FORBIDDEN' ||
        memberBind.json.code === 'RESOURCE_NOT_FOUND',
      `non-owner bind denied: ${JSON.stringify(memberBind.json)}`,
    );

    // 草稿对普通成员不可见（RESOURCE_NOT_FOUND）；发布后再验成员可读绑定列表。
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
    assert(published.json.data.status === 'PUBLISHED', 'activity published');

    const listed = await api(`/activities/${activityId}/books?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(listed.json), `list binds: ${JSON.stringify(listed.json)}`);
    assert(listed.json.data.total >= 1, 'has binding');

    const unbind = await api(`/activities/${activityId}/books/${bookA}`, {
      method: 'DELETE',
      token: owner.accessToken,
    });
    assert(okEnvelope(unbind.json), `unbind: ${JSON.stringify(unbind.json)}`);
    r.pass('activity-bind', activityId);
  } catch (error) {
    r.fail('activity-bind', error.message);
  }

  process.exit(r.print('M9-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
