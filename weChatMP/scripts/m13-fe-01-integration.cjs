/**
 * M13-FE-01 打卡日记标题本机 HTTP 联调。
 * 对齐 M13-PM-01 R1 / M13-BE-01：提交必填 1–40 字标题、详情/历史/版本返回、编辑新版本、缺标题/超长校验。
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
    process.exit(r.print('M13-FE-01') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m13fe01-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M13-FE-01') ? 0 : 1);
  }

  let activityId = '';
  let submissionId = '';
  let targetDate = '';

  try {
    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M13FE01日记标题',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(created.json), `create act: ${JSON.stringify(created.json)}`);
    activityId = created.json.data.id;
    await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    r.pass('seed-activity', activityId);
  } catch (error) {
    r.fail('seed-activity', error.message);
    process.exit(r.print('M13-FE-01') ? 0 : 1);
  }

  try {
    const missing = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe01-missing') },
      body: { activityId, omitTitle: true, text: '没有标题的打卡' },
    });
    assert(
      missing.status === 400 || missing.json?.code === 'VALIDATION_FAILED',
      `expected missing title fail: ${JSON.stringify(missing.json)}`,
    );
    r.pass('reject-missing-title', missing.json?.message || missing.json?.code);
  } catch (error) {
    r.fail('reject-missing-title', error.message);
  }

  try {
    const long = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe01-long') },
      body: { activityId, title: '字'.repeat(41), text: '超长标题' },
    });
    assert(
      long.status === 400 || long.json?.code === 'VALIDATION_FAILED',
      `expected long title fail: ${JSON.stringify(long.json)}`,
    );
    r.pass('reject-long-title', long.json?.message || long.json?.code);
  } catch (error) {
    r.fail('reject-long-title', error.message);
  }

  try {
    const submitted = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe01-ok') },
      body: {
        activityId,
        title: '今日阅读 20 分钟',
        text: '完成了示例日记正文，用于标题联调。'.repeat(2),
      },
    });
    assert(okEnvelope(submitted.json), `submit: ${JSON.stringify(submitted.json)}`);
    submissionId = submitted.json.data.id;
    targetDate = submitted.json.data.targetDate;
    r.pass('submit-with-title', `${submissionId} @${targetDate}`);
  } catch (error) {
    r.fail('submit-with-title', error.message);
    process.exit(r.print('M13-FE-01') ? 0 : 1);
  }

  try {
    const detail = await api(`/checkins/${submissionId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    const versionTitle = detail.json.data.version?.title;
    assert(versionTitle === '今日阅读 20 分钟', `detail title=${versionTitle}`);
    r.pass('detail-has-title', versionTitle);
  } catch (error) {
    r.fail('detail-has-title', error.message);
  }

  try {
    const edited = await api(`/checkins/${submissionId}/versions`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe01-edit') },
      body: {
        title: '今日阅读 30 分钟',
        text: '编辑后的正文仍保留标题新版本。',
        reason: '补充标题',
      },
    });
    assert(okEnvelope(edited.json), `edit: ${JSON.stringify(edited.json)}`);
    const versions = await api(`/checkins/${submissionId}/versions?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(versions.json), `versions: ${JSON.stringify(versions.json)}`);
    const latest = (versions.json.data.items || [])[0];
    assert(latest?.title === '今日阅读 30 分钟', `latest=${latest?.title}`);
    r.pass('edit-title-new-version', `v=${latest?.versionNo}`);
  } catch (error) {
    r.fail('edit-title-new-version', error.message);
  }

  try {
    const day = await api(
      `/checkins/history/days/${encodeURIComponent(targetDate)}?scope=OWN&page=1&pageSize=20&activityId=${activityId}`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(day.json), `day: ${JSON.stringify(day.json)}`);
    const hit = (day.json.data.items || []).find((row) => row.id === submissionId);
    assert(hit, 'submission missing in day list');
    assert(hit.title === '今日阅读 30 分钟', `list title=${hit.title}`);
    r.pass('history-list-title', hit.title);
  } catch (error) {
    r.fail('history-list-title', error.message);
  }

  process.exit(r.print('M13-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
