/**
 * M7-FE-01 帮助中心 + 新手引导本机 HTTP 联调（对齐 M7-PM-01 / M7-BE-01）。
 */
const {
  api,
  assert,
  login,
  uid,
  createReporter,
  ensureHealth,
  okEnvelope,
} = require('./lib/m2-integration-common.cjs');

const EXPECTED_CATEGORY_CODES = [
  'GETTING_STARTED',
  'CREATE_ACTIVITY',
  'CHECKIN_FILES',
  'REMINDER_MAKEUP',
  'PRIVACY_ACCOUNT',
  'FAQ',
];

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M7-FE-01') ? 0 : 1);
  }

  let user;
  try {
    user = await login(uid('m7fe01-user'));
    r.pass('local-login', `user=${user.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M7-FE-01') ? 0 : 1);
  }

  const token = user.accessToken;
  let firstArticleId = '';

  try {
    const cats = await api('/help/categories', { token });
    assert(okEnvelope(cats.json), `categories: ${JSON.stringify(cats.json)}`);
    const list = Array.isArray(cats.json.data) ? cats.json.data : cats.json.data?.items || [];
    assert(list.length === 6, `expect 6 categories got ${list.length}`);
    const codes = list.map((row) => row.code);
    assert(
      EXPECTED_CATEGORY_CODES.every((code) => codes.includes(code)),
      `missing codes: ${JSON.stringify(codes)}`,
    );
    r.pass('help-categories', codes.join(','));
  } catch (error) {
    r.fail('help-categories', error.message);
  }

  try {
    const emptyQ = await api('/help/articles?q=&page=1&pageSize=20', { token });
    assert(okEnvelope(emptyQ.json), `empty q: ${JSON.stringify(emptyQ.json)}`);
    const emptyItems = emptyQ.json.data.items || [];
    assert(emptyItems.length === 0, 'empty q must return empty list');

    const reminder = await api(
      `/help/articles?q=${encodeURIComponent('提醒')}&page=1&pageSize=20`,
      { token },
    );
    assert(okEnvelope(reminder.json), `q=提醒: ${JSON.stringify(reminder.json)}`);
    assert((reminder.json.data.items || []).length > 0, '提醒 search should hit FAQ');

    const subscribe = await api(
      `/help/articles?q=${encodeURIComponent('订阅')}&page=1&pageSize=20`,
      { token },
    );
    assert(okEnvelope(subscribe.json), `q=订阅: ${JSON.stringify(subscribe.json)}`);
    assert((subscribe.json.data.items || []).length > 0, '订阅 search should hit');

    const all = await api('/help/articles?page=1&pageSize=30', { token });
    assert(okEnvelope(all.json), `all articles: ${JSON.stringify(all.json)}`);
    assert(all.json.data.total >= 17, `expect >=17 seeded articles got ${all.json.data.total}`);
    firstArticleId = (all.json.data.items || [])[0]?.id || '';
    assert(firstArticleId, 'need at least one published article');
    r.pass('help-articles-search', `total=${all.json.data.total}`);
  } catch (error) {
    r.fail('help-articles-search', error.message);
  }

  try {
    const detail = await api(`/help/articles/${firstArticleId}`, { token });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    assert(
      String(detail.json.data.content || '').length > 0,
      'article content required',
    );
    const body = JSON.stringify(detail.json.data);
    assert(!body.includes('无限推送'), 'must not contain 无限推送');

    const missing = await api('/help/articles/00000000-0000-4000-8000-000000000000', {
      token,
    });
    assert(
      missing.status === 404 || missing.json.code === 'RESOURCE_NOT_FOUND',
      `expect 404 got ${missing.status} ${JSON.stringify(missing.json)}`,
    );
    r.pass('help-article-detail', firstArticleId);
  } catch (error) {
    r.fail('help-article-detail', error.message);
  }

  try {
    const guide = await api('/me/onboarding-guide', { token });
    assert(okEnvelope(guide.json), `guide get: ${JSON.stringify(guide.json)}`);
    assert(guide.json.data.currentGuideVersion === 1, 'currentGuideVersion=1');
    assert(guide.json.data.shouldShow === true, 'fresh user shouldShow=true');

    const dismissed = await api('/me/onboarding-guide', {
      method: 'PUT',
      token,
      body: { guideVersion: 1, guideStatus: 'DISMISSED' },
    });
    assert(okEnvelope(dismissed.json), `dismiss: ${JSON.stringify(dismissed.json)}`);
    assert(dismissed.json.data.shouldShow === false, 'after DISMISSED shouldShow=false');
    assert(dismissed.json.data.guideStatus === 'DISMISSED', 'status DISMISSED');

    const again = await api('/me/onboarding-guide', { token });
    assert(okEnvelope(again.json), `guide again: ${JSON.stringify(again.json)}`);
    assert(again.json.data.shouldShow === false, 'persist DISMISSED');

    const completed = await api('/me/onboarding-guide', {
      method: 'PUT',
      token,
      body: { guideVersion: 1, guideStatus: 'COMPLETED' },
    });
    assert(okEnvelope(completed.json), `complete: ${JSON.stringify(completed.json)}`);
    assert(completed.json.data.shouldShow === false, 'after COMPLETED shouldShow=false');
    assert(completed.json.data.guideStatus === 'COMPLETED', 'status COMPLETED');
    r.pass('onboarding-guide', 'shouldShow → DISMISS/COMPLETE');
  } catch (error) {
    r.fail('onboarding-guide', error.message);
  }

  try {
    const forbidden = await api('/help/manage/articles?page=1&pageSize=5', { token });
    assert(
      forbidden.status === 403 ||
        forbidden.json.code === 'FORBIDDEN' ||
        forbidden.json.code === 'PLATFORM_ROLE_REQUIRED',
      `expect 403 manage got ${forbidden.status} ${JSON.stringify(forbidden.json)}`,
    );
    r.pass('manage-forbidden-for-normal-user', String(forbidden.json.code || forbidden.status));
  } catch (error) {
    r.fail('manage-forbidden-for-normal-user', error.message);
  }

  process.exit(r.print('M7-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
