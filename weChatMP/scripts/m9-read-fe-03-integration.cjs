/**
 * M9-READ-FE-03 同屏预览图流本机 HTTP 联调。
 * 对齐 book-contract content/preview、m9-read-fe-03-preview-contract。
 * 用法：node scripts/m9-read-fe-03-integration.cjs
 *
 * PDF 路径必过；DOCX 需本机 LibreOffice（否则 skip）；真机同屏录音属 QA。
 */
const { randomUUID } = require('node:crypto');
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  okEnvelope,
  isoIn,
  BASE,
} = require('./lib/m2-integration-common.cjs');

const ORIGIN = BASE.replace(/\/api\/v1$/, '');

/** Minimal one-page PDF. */
function makeTestPdf() {
  return Buffer.from(
    `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length 44 >>stream
BT /F1 24 Tf 40 80 Td (EasyHe) Tj ET
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000266 00000 n 
0000000361 00000 n 
trailer<< /Size 6 /Root 1 0 R >>
startxref
441
%%EOF
`,
  );
}

function makeTestM4a(durationMs) {
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftyp', 4, 'ascii');
  ftyp.write('isom', 8, 'ascii');
  const mvhd = Buffer.alloc(28);
  mvhd.writeUInt32BE(28, 0);
  mvhd.write('mvhd', 4, 'ascii');
  mvhd.writeUInt32BE(1000, 20);
  mvhd.writeUInt32BE(durationMs, 24);
  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(8 + mvhd.length, 0);
  moov.write('moov', 4, 'ascii');
  return Buffer.concat([ftyp, moov, mvhd]);
}

function audioRules() {
  return {
    frequencyType: 'DAILY',
    dailySubmissionLimit: 10,
    allowViewOthers: false,
    contentRule: {
      text: { enabled: false, required: false, maxLength: 5000 },
      image: { enabled: false, required: false, maxCount: 9 },
      file: { enabled: false, required: false, maxCount: 5 },
      audio: {
        enabled: true,
        required: true,
        maxCount: 1,
        minDurationMs: 3000,
        maxDurationMs: 600000,
      },
      minimumContentTypes: 1,
    },
  };
}

async function uploadDocument(token, activityId, bytes, originalName, mimeType) {
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readfe03-up') },
    body: {
      activityId,
      batchId,
      category: 'DOCUMENT',
      originalName,
      mimeType,
      sizeBytes: bytes.length,
    },
  });
  assert(okEnvelope(sessionRes.json), `session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  assert(session.grant && session.grant.mode === 'local', 'expected local grant');
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: { 'content-type': mimeType, Authorization: `Bearer ${token}` },
    body: bytes,
  });
  assert(put.ok, `PUT ${put.status}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
  return completed.json.data.fileId;
}

async function uploadAudio(token, activityId, durationMs) {
  const bytes = makeTestM4a(durationMs);
  const batchId = randomUUID();
  const sessionRes = await api('/uploads/sessions', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': idem('m9readfe03-au') },
    body: {
      activityId,
      batchId,
      category: 'AUDIO',
      originalName: 'voice.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: bytes.length,
    },
  });
  assert(okEnvelope(sessionRes.json), `audio session: ${JSON.stringify(sessionRes.json)}`);
  const session = sessionRes.json.data;
  const put = await fetch(`${ORIGIN}${session.grant.uploadUrl}`, {
    method: 'PUT',
    headers: { 'content-type': 'audio/mp4', Authorization: `Bearer ${token}` },
    body: bytes,
  });
  assert(put.ok, `audio PUT ${put.status}`);
  const completed = await api(`/uploads/sessions/${session.id}/complete`, {
    method: 'POST',
    token,
  });
  assert(okEnvelope(completed.json), `audio complete: ${JSON.stringify(completed.json)}`);
  return { fileId: completed.json.data.fileId, batchId };
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M9-READ-FE-03') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m9readfe03-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M9-READ-FE-03') ? 0 : 1);
  }

  let activityId = '';
  let bookId = '';
  let textBookId = '';

  try {
    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe03-act') },
      body: {
        type: 'CHECKIN',
        title: 'M9READFE03预览朗读',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: audioRules(),
      },
    });
    assert(okEnvelope(created.json), `activity: ${JSON.stringify(created.json)}`);
    activityId = created.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
    r.pass('activity', activityId);
  } catch (error) {
    r.fail('activity', error.message);
    process.exit(r.print('M9-READ-FE-03') ? 0 : 1);
  }

  try {
    const fileId = await uploadDocument(
      owner.accessToken,
      activityId,
      makeTestPdf(),
      'preview.pdf',
      'application/pdf',
    );
    const book = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe03-book') },
      body: { title: 'PDF同屏预览书', contentFileId: fileId },
    });
    assert(okEnvelope(book.json), `book: ${JSON.stringify(book.json)}`);
    bookId = book.json.data.id;

    const txtFileId = await uploadDocument(
      owner.accessToken,
      activityId,
      Buffer.from('plain text body', 'utf8'),
      'notes.txt',
      'text/plain',
    );
    const textBook = await api('/books', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe03-text') },
      body: { title: 'TXT不可预览书', contentFileId: txtFileId },
    });
    assert(okEnvelope(textBook.json), `text book: ${JSON.stringify(textBook.json)}`);
    textBookId = textBook.json.data.id;
    r.pass('create-pdf-book', bookId);
  } catch (error) {
    r.fail('create-pdf-book', error.message);
    process.exit(r.print('M9-READ-FE-03') ? 0 : 1);
  }

  try {
    const before = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(okEnvelope(before.json), `read: ${JSON.stringify(before.json)}`);
    assert(before.json.data.lastReadAt == null, 'preview must not set lastReadAt before');

    const preview = await api(`/books/${bookId}/content/preview`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(preview.json), `preview: ${JSON.stringify(preview.json)}`);
    const data = preview.json.data;
    assert(data.pageCount >= 1 && Array.isArray(data.pages) && data.pages.length >= 1, 'pages');
    assert(data.pages[0].url && data.pages[0].expiresAt, 'page url');

    const pageUrl = /^https?:\/\//i.test(data.pages[0].url)
      ? data.pages[0].url
      : `${ORIGIN}${data.pages[0].url}`;
    const img = await fetch(pageUrl, {
      headers: { Authorization: `Bearer ${owner.accessToken}` },
    });
    assert(img.ok, `page GET ${img.status}`);
    const buf = Buffer.from(await img.arrayBuffer());
    assert(buf.length > 50 && buf[0] === 0x89 && buf[1] === 0x50, 'png magic');

    const after = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(okEnvelope(after.json), `read after: ${JSON.stringify(after.json)}`);
    assert(after.json.data.lastReadAt == null, 'preview must not change lastReadAt');
    r.pass('pdf-preview-pages', `pages=${data.pageCount}`);
  } catch (error) {
    r.fail('pdf-preview-pages', error.message);
  }

  try {
    const forged = await api(`/books/${randomUUID()}/content/preview`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      forged.status === 404 && forged.json.code === 'RESOURCE_NOT_FOUND',
      `forged: ${JSON.stringify(forged.json)}`,
    );
    r.pass('preview-authz-404', 'ok');
  } catch (error) {
    r.fail('preview-authz-404', error.message);
  }

  try {
    const textPreview = await api(`/books/${textBookId}/content/preview`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      textPreview.status === 400 && textPreview.json.code === 'VALIDATION_FAILED',
      `text preview: ${JSON.stringify(textPreview.json)}`,
    );
    r.pass('preview-rejects-text', textPreview.json.code);
  } catch (error) {
    r.fail('preview-rejects-text', error.message);
  }

  try {
    const audio = await uploadAudio(owner.accessToken, activityId, 3200);
    const submitted = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m9readfe03-ck') },
      body: {
        activityId,
        bookId,
        fileIds: [audio.fileId],
        batchId: audio.batchId,
      },
    });
    assert(okEnvelope(submitted.json), `checkin: ${JSON.stringify(submitted.json)}`);
    const after = await api(`/books/${bookId}/read`, { token: owner.accessToken });
    assert(after.json.data.lastReadAt, 'lastReadAt after checkin');
    r.pass('checkin-with-pdf-book', submitted.json.data.id);
  } catch (error) {
    r.fail('checkin-with-pdf-book', error.message);
  }

  process.exit(r.print('M9-READ-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
