/**
 * M9-FE-04 三来源选书与公开申请本机 HTTP 联调。
 * 对齐 services/books.ts 与 backend/docs/archive/retired/m9-be-05-public-book-contract.md。
 * 用法：node scripts/m9-fe-04-integration.cjs
 * 前置：API 已启动；脚本会临时授予 PLATFORM_SUPER 完成审核与系统书硬路径。
 */
const path = require('node:path');
const fs = require('node:fs');
const backendRoot = path.join(__dirname, '../../backend');
try {
  require(path.join(backendRoot, 'node_modules/dotenv')).config({
    path: path.join(backendRoot, '.env'),
  });
} catch (_error) {
  const envPath = path.join(backendRoot, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}
const { PrismaClient } = require(path.join(backendRoot, 'node_modules/@prisma/client'));
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
} = require('./lib/m2-integration-common.cjs');

const db = new PrismaClient();

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-FE-04') ? 0 : 1);
  }

  let author;
  let reader;
  try {
    author = await login(uid('m9fe04-author'));
    reader = await login(uid('m9fe04-reader'));
    r.pass('local-login', `author=${author.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-FE-04') ? 0 : 1);
  }

  const title = `M9FE04开放阅读-${Date.now().toString(16).slice(-6)}`;
  let bookId = '';

  try {
    const created = await api('/books', {
      method: 'POST',
      token: author.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe04-book') },
      body: { title, author: '联调作者' },
    });
    assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
    const book = created.json.data;
    bookId = book.id;
    assert(book.source === 'USER_CREATED', `source=${book.source}`);
    assert(
      book.visibility === 'PRIVATE' || book.visibility === undefined,
      `visibility=${book.visibility}`,
    );
    assert(
      book.reviewStatus === 'NONE' || book.reviewStatus === undefined || book.reviewStatus === null,
      `reviewStatus=${book.reviewStatus}`,
    );
    r.pass('create-private-defaults', bookId);
  } catch (error) {
    r.fail('create-private-defaults', error.message);
    process.exit(r.print('M9-FE-04') ? 0 : 1);
  }

  try {
    const pendingDiscover = await api(
      `/books/discover/public?title=${encodeURIComponent(title)}&page=1&pageSize=20`,
      { token: reader.accessToken },
    );
    assert(okEnvelope(pendingDiscover.json), `discover before: ${JSON.stringify(pendingDiscover.json)}`);
    assert(
      !(pendingDiscover.json.data.items || []).some((item) => item.id === bookId),
      'private book must not appear in discover',
    );

    const requested = await api(`/books/${bookId}/publication-request`, {
      method: 'POST',
      token: author.accessToken,
    });
    assert(okEnvelope(requested.json), `request: ${JSON.stringify(requested.json)}`);
    assert(requested.json.data.reviewStatus === 'PENDING', `pending=${requested.json.data.reviewStatus}`);
    assert(requested.json.data.visibility === 'PRIVATE', 'pending stays PRIVATE');

    const again = await api(`/books/${bookId}/publication-request`, {
      method: 'POST',
      token: author.accessToken,
    });
    assert(okEnvelope(again.json), `request idempotent: ${JSON.stringify(again.json)}`);
    assert(again.json.data.reviewStatus === 'PENDING', 'idempotent pending');

    const outsider = await api(`/books/${bookId}/publication-request`, {
      method: 'POST',
      token: reader.accessToken,
    });
    assert(
      outsider.status === 404 ||
        outsider.json.code === 'RESOURCE_NOT_FOUND' ||
        outsider.status === 403,
      `non-author denied: ${JSON.stringify(outsider.json)}`,
    );

    const stillHidden = await api(
      `/books/discover/public?title=${encodeURIComponent(title)}&page=1&pageSize=20`,
      { token: reader.accessToken },
    );
    assert(okEnvelope(stillHidden.json), `discover pending: ${JSON.stringify(stillHidden.json)}`);
    assert(
      !(stillHidden.json.data.items || []).some((item) => item.id === bookId),
      'PENDING must not appear in discover',
    );
    r.pass('request-pending-hidden', 'PENDING + non-author denied');
  } catch (error) {
    r.fail('request-pending-hidden', error.message);
  }

  try {
    const withdrawn = await api(`/books/${bookId}/withdraw-publication`, {
      method: 'POST',
      token: author.accessToken,
    });
    assert(okEnvelope(withdrawn.json), `withdraw: ${JSON.stringify(withdrawn.json)}`);
    assert(
      withdrawn.json.data.reviewStatus === 'WITHDRAWN',
      `withdrawn=${withdrawn.json.data.reviewStatus}`,
    );
    assert(withdrawn.json.data.visibility === 'PRIVATE', 'withdrawn PRIVATE');

    const afterWithdraw = await api(
      `/books/discover/public?title=${encodeURIComponent(title)}&page=1&pageSize=20`,
      { token: reader.accessToken },
    );
    assert(okEnvelope(afterWithdraw.json), `discover withdrawn: ${JSON.stringify(afterWithdraw.json)}`);
    assert(
      !(afterWithdraw.json.data.items || []).some((item) => item.id === bookId),
      'WITHDRAWN must not appear',
    );

    const reRequest = await api(`/books/${bookId}/publication-request`, {
      method: 'POST',
      token: author.accessToken,
    });
    assert(okEnvelope(reRequest.json), `re-request: ${JSON.stringify(reRequest.json)}`);
    assert(reRequest.json.data.reviewStatus === 'PENDING', 're-request after withdraw');
    r.pass('withdraw-and-rerequest', bookId);
  } catch (error) {
    r.fail('withdraw-and-rerequest', error.message);
  }

  let staffId = '';
  try {
    staffId = reader.user.id;
    await db.platformUserRole.upsert({
      where: { userId_role: { userId: staffId, role: 'PLATFORM_SUPER' } },
      create: { userId: staffId, role: 'PLATFORM_SUPER' },
      update: {},
    });
    r.pass('staff-role-seed', `PLATFORM_SUPER=${staffId}`);
  } catch (error) {
    r.fail('staff-role-seed', error.message);
  }

  try {
    const reviewed = await api(`/staff/books/${bookId}/review`, {
      method: 'POST',
      token: reader.accessToken,
      body: { decision: 'APPROVE' },
    });
    assert(okEnvelope(reviewed.json), `approve: ${JSON.stringify(reviewed.json)}`);
    assert(reviewed.json.data.visibility === 'PUBLIC', 'approved PUBLIC');
    assert(reviewed.json.data.reviewStatus === 'APPROVED', 'approved APPROVED');

    const listed = await api(
      `/books/discover/public?title=${encodeURIComponent(title)}&page=1&pageSize=20`,
      { token: reader.accessToken },
    );
    assert(okEnvelope(listed.json), `discover approved: ${JSON.stringify(listed.json)}`);
    const hit = (listed.json.data.items || []).find((item) => item.id === bookId);
    assert(hit, 'approved book visible in discover');
    assert(hit.source === 'USER_CREATED', `source=${hit.source}`);
    assert(!('contentText' in hit) || hit.contentText == null, 'discover must not expose content');
    assert(!hit.coverFileId && !hit.contentFileId, 'discover must not expose file ids');

    const shelfGroup = await api('/groups', {
      method: 'POST',
      token: reader.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe04-g') },
      body: {
        name: 'M9FE04公开引用圈',
        description: '',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(shelfGroup.json), `group: ${JSON.stringify(shelfGroup.json)}`);
    const groupId = shelfGroup.json.data.id;
    const added = await api(`/groups/${groupId}/books`, {
      method: 'POST',
      token: reader.accessToken,
      body: { bookId },
    });
    assert(okEnvelope(added.json), `add public to shelf: ${JSON.stringify(added.json)}`);
    r.pass('approve-and-discover', 'PUBLIC discover + shelf reference');
  } catch (error) {
    r.fail('approve-and-discover', error.message);
  }

  try {
    const catalogTitle = `M9FE04系统书-${Date.now().toString(16).slice(-4)}`;
    const catalog = await api('/staff/books/catalog', {
      method: 'POST',
      token: reader.accessToken,
      headers: { 'Idempotency-Key': idem('m9fe04-cat') },
      body: { title: catalogTitle },
    });
    assert(
      (catalog.status === 200 || catalog.status === 201) && okEnvelope(catalog.json),
      `catalog: ${JSON.stringify(catalog.json)}`,
    );
    assert(catalog.json.data.source === 'CATALOG', `catalog source=${catalog.json.data.source}`);
    const found = await api(
      `/books/discover/public?title=${encodeURIComponent(catalogTitle)}&page=1&pageSize=20`,
      { token: reader.accessToken },
    );
    assert(okEnvelope(found.json), `catalog discover: ${JSON.stringify(found.json)}`);
    assert(
      (found.json.data.items || []).some((item) => item.source === 'CATALOG'),
      'CATALOG appears in discover',
    );
    r.pass('catalog-discover', catalogTitle);
  } catch (error) {
    r.fail('catalog-discover', error.message);
  }

  try {
    const mine = await api('/books?page=1&pageSize=20', { token: author.accessToken });
    assert(okEnvelope(mine.json), `list mine: ${JSON.stringify(mine.json)}`);
    const row = (mine.json.data.items || []).find((item) => item.id === bookId);
    assert(row, 'author still sees own book after publication flow');
    r.pass('author-mine-list', `reviewStatus=${row.reviewStatus}`);
  } catch (error) {
    r.fail('author-mine-list', error.message);
  }

  try {
    if (staffId) {
      await db.platformUserRole
        .deleteMany({ where: { userId: staffId, role: 'PLATFORM_SUPER' } })
        .catch(() => {});
    }
  } finally {
    await db.$disconnect().catch(() => {});
  }

  process.exit(r.print('M9-FE-04') ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  try {
    await db.$disconnect();
  } catch (_) {}
  process.exit(1);
});
