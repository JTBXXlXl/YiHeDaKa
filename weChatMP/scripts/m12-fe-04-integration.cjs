/**
 * M12-FE-04 目标天数与规则版本本机 HTTP 联调。
 * 对齐 activity-contract M12-BE-04 / PM-02 R3：
 *   targetCheckinDays 1–366|null、详情进度、发布后改目标 bump 版本、禁改冻结规则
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
    process.exit(r.print('M12-FE-04') ? 0 : 1);
  }

  let owner;
  try {
    owner = await login(uid('m12fe04-owner'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M12-FE-04') ? 0 : 1);
  }

  let activityId = '';
  let publishedVersion = 0;

  try {
    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe04-act') },
      body: {
        type: 'CHECKIN',
        title: 'M12FE04目标天数',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(40 * 24),
        rules: checkinRules(),
        targetCheckinDays: 7,
      },
    });
    assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
    activityId = created.json.data.id;
    assert(created.json.data.targetCheckinDays === 7, 'target set on create');
    assert(created.json.data.ruleVersion === 1, `draft version=${created.json.data.ruleVersion}`);
    assert(created.json.data.ruleEffectiveAt, 'ruleEffectiveAt present');
    r.pass('create-with-target', `id=${activityId}`);
  } catch (error) {
    r.fail('create-with-target', error.message);
    process.exit(r.print('M12-FE-04') ? 0 : 1);
  }

  try {
    const bad = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m12fe04-bad') },
      body: {
        type: 'CHECKIN',
        title: '非法目标',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
        targetCheckinDays: 400,
      },
    });
    assert(
      bad.status === 400 || bad.json?.code === 'VALIDATION_FAILED',
      `expected validation, got ${JSON.stringify(bad.json)}`,
    );
    r.pass('reject-out-of-range', bad.json?.code || String(bad.status));
  } catch (error) {
    r.fail('reject-out-of-range', error.message);
  }

  try {
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);
    publishedVersion = published.json.data.ruleVersion || 1;
    assert(published.json.data.targetCheckinDays === 7, 'target survives publish');
    assert(
      typeof published.json.data.targetCheckinCompletedDays === 'number',
      'progress field for set target',
    );
    r.pass('publish-keeps-target-progress', `v=${publishedVersion} done=${published.json.data.targetCheckinCompletedDays}`);
  } catch (error) {
    r.fail('publish-keeps-target-progress', error.message);
  }

  try {
    const frozen = await api(`/activities/${activityId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: {
        title: 'M12FE04目标天数',
        timezone: 'UTC',
        startAt: isoIn(-1),
        rules: checkinRules(),
      },
    });
    assert(
      frozen.status === 409 || frozen.json?.code === 'CONFLICT',
      `expected conflict on frozen rules: ${JSON.stringify(frozen.json)}`,
    );
    r.pass('published-rules-frozen', frozen.json?.code || String(frozen.status));
  } catch (error) {
    r.fail('published-rules-frozen', error.message);
  }

  try {
    const updated = await api(`/activities/${activityId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: {
        title: 'M12FE04目标天数-改',
        targetCheckinDays: 14,
      },
    });
    assert(okEnvelope(updated.json), `update target: ${JSON.stringify(updated.json)}`);
    assert(updated.json.data.targetCheckinDays === 14, 'target updated');
    assert(
      Number(updated.json.data.ruleVersion) > Number(publishedVersion),
      `version should advance: before=${publishedVersion} after=${updated.json.data.ruleVersion}`,
    );
    r.pass('published-target-bumps-version', `v=${updated.json.data.ruleVersion}`);
  } catch (error) {
    r.fail('published-target-bumps-version', error.message);
  }

  try {
    const cleared = await api(`/activities/${activityId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: { title: 'M12FE04目标天数-改', targetCheckinDays: null },
    });
    assert(okEnvelope(cleared.json), `clear: ${JSON.stringify(cleared.json)}`);
    assert(
      cleared.json.data.targetCheckinDays == null,
      `cleared=${cleared.json.data.targetCheckinDays}`,
    );
    assert(
      cleared.json.data.targetCheckinCompletedDays === undefined,
      'progress omitted when target unset',
    );
    r.pass('clear-target', `v=${cleared.json.data.ruleVersion}`);
  } catch (error) {
    r.fail('clear-target', error.message);
  }

  try {
    const detail = await api(`/activities/${activityId}`, { token: owner.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.ruleVersion >= 1, 'ruleVersion');
    assert(detail.json.data.ruleEffectiveAt, 'ruleEffectiveAt');
    r.pass('detail-rule-meta', `v=${detail.json.data.ruleVersion}`);
  } catch (error) {
    r.fail('detail-rule-meta', error.message);
  }

  process.exit(r.print('M12-FE-04') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
