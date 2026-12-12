/**
 * M4-FE-05 补卡规则 / 申请 / 审批 / 补交本机接口联调。
 * 对齐 services/makeup.ts 与 backend/docs/makeup-contract.md（M4-BE-08）。
 * 用法：node scripts/m4-fe-05-integration.cjs
 *
 * 真机入口与弱网 UI 属手工/M4-QA；本脚本覆盖 HTTP 主路径与错误码。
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

function shanghaiYmd(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function defaultRuleBody(overrides = {}) {
  return {
    enabled: true,
    requestWindowDays: 7,
    monthlyQuota: 2,
    activityQuota: null,
    requiresApproval: true,
    restoreStreak: false,
    countForLeaderboard: false,
    ...overrides,
  };
}

async function main() {
  const r = createReporter();
  const day1 = shanghaiYmd(-1);
  const day2 = shanghaiYmd(-2);
  const day3 = shanghaiYmd(-3);
  const dayFar = shanghaiYmd(-10);

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M4-FE-05') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m4fe05-owner'));
    member = await login(uid('m4fe05-mem'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M4-FE-05') ? 0 : 1);
  }

  let activityId = '';
  try {
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-act') },
      body: {
        type: 'CHECKIN',
        title: 'M4FE05补卡活动',
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-14 * 24),
        endAt: isoIn(48),
        rules: checkinRules(),
      },
    });
    assert(okEnvelope(act.json), `create: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-inv') },
      body: { targetType: 'ACTIVITY', targetId: activityId, maxUses: 5 },
    });
    assert(okEnvelope(invite.json) || invite.status === 201, `invite: ${JSON.stringify(invite.json)}`);
    const joined = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(
      okEnvelope(joined.json) || joined.status === 200 || joined.status === 409,
      `join: ${JSON.stringify(joined.json)}`,
    );
    r.pass('activity-ready', activityId);
  } catch (error) {
    r.fail('activity-ready', error.message);
    process.exit(r.print('M4-FE-05') ? 0 : 1);
  }

  const ruleBody = defaultRuleBody();
  try {
    const forbidden = await api(`/activities/${activityId}/makeup-rule`, {
      method: 'PUT',
      token: member.accessToken,
      body: ruleBody,
    });
    assert(
      forbidden.status === 404 ||
        forbidden.json.code === 'RESOURCE_NOT_FOUND' ||
        forbidden.status === 403,
      `member upsert rule: ${JSON.stringify(forbidden.json)}`,
    );

    const saved = await api(`/activities/${activityId}/makeup-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: ruleBody,
    });
    assert(okEnvelope(saved.json), `upsert: ${JSON.stringify(saved.json)}`);
    assert(saved.json.data.enabled === true, 'enabled');
    assert(saved.json.data.requiresApproval === true, 'requiresApproval');

    const again = await api(`/activities/${activityId}/makeup-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: ruleBody,
    });
    assert(okEnvelope(again.json), `idempotent upsert: ${JSON.stringify(again.json)}`);

    const got = await api(`/activities/${activityId}/makeup-rule`, {
      token: member.accessToken,
    });
    assert(okEnvelope(got.json), `get rule: ${JSON.stringify(got.json)}`);
    assert(got.json.data.enabled === true, 'member can read rule');
    r.pass('upsert-rule', `v=${got.json.data.version}`);
  } catch (error) {
    r.fail('upsert-rule', error.message);
  }

  let requestId = '';
  try {
    const applyKey = idem('m4fe05-req1');
    const body = { targetDate: day1, reason: '漏打补申请' };
    const created = await api(`/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': applyKey },
      body,
    });
    assert(okEnvelope(created.json), `apply: ${JSON.stringify(created.json)}`);
    requestId = created.json.data.id;
    assert(created.json.data.status === 'PENDING', `status=${created.json.data.status}`);
    assert(created.json.data.targetDate === day1, `targetDate=${created.json.data.targetDate}`);

    const replay = await api(`/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': applyKey },
      body,
    });
    assert(okEnvelope(replay.json), `apply replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === requestId, 'apply idempotent id');

    const mine = await api('/me/makeup-requests?page=1&pageSize=20', {
      token: member.accessToken,
    });
    assert(okEnvelope(mine.json), `mine: ${JSON.stringify(mine.json)}`);
    assert(
      (mine.json.data.items || []).some((item) => item.id === requestId),
      'mine list missing request',
    );

    const pending = await api(
      `/activities/${activityId}/makeup-requests?page=1&pageSize=20&status=PENDING`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(pending.json), `activity list: ${JSON.stringify(pending.json)}`);
    assert(
      (pending.json.data.items || []).some((item) => item.id === requestId),
      'owner pending missing request',
    );

    const memberList = await api(`/activities/${activityId}/makeup-requests?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(
      memberList.status === 404 || memberList.json.code === 'RESOURCE_NOT_FOUND',
      `member activity list denied: ${JSON.stringify(memberList.json)}`,
    );
    r.pass('apply-request', `${requestId} day=${day1}`);
  } catch (error) {
    r.fail('apply-request', error.message);
  }

  let submissionId = '';
  try {
    if (!requestId) throw new Error('no request');

    const earlySubmit = await api(`/makeup-requests/${requestId}/submission`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-early') },
      body: { title: '补卡提交', text: '尚未审批' },
    });
    assert(
      earlySubmit.status === 409 || earlySubmit.json.code === 'CONFLICT',
      `submit before approve: ${JSON.stringify(earlySubmit.json)}`,
    );

    const memberApprove = await api(`/makeup-requests/${requestId}/approve`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(
      memberApprove.status === 404 || memberApprove.json.code === 'RESOURCE_NOT_FOUND',
      `member approve: ${JSON.stringify(memberApprove.json)}`,
    );

    const approved = await api(`/makeup-requests/${requestId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
      body: { comment: '同意补卡' },
    });
    assert(okEnvelope(approved.json), `approve: ${JSON.stringify(approved.json)}`);
    assert(approved.json.data.status === 'APPROVED', `status=${approved.json.data.status}`);

    const approveAgain = await api(`/makeup-requests/${requestId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
      body: { comment: '同意补卡' },
    });
    assert(okEnvelope(approveAgain.json), `approve retry: ${JSON.stringify(approveAgain.json)}`);

    const submitKey = idem('m4fe05-sub1');
    const submitted = await api(`/makeup-requests/${requestId}/submission`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': submitKey },
      body: { title: '补卡提交', text: '补卡内容：昨日阅读' },
    });
    assert(okEnvelope(submitted.json), `submit: ${JSON.stringify(submitted.json)}`);
    submissionId = submitted.json.data.submissionId;
    assert(submitted.json.data.requestId === requestId, 'requestId');
    assert(submitted.json.data.targetDate === day1, `targetDate=${submitted.json.data.targetDate}`);
    assert(submitted.json.data.actualSubmittedAt, 'actualSubmittedAt');
    assert(submitted.json.data.versionId, 'versionId');

    const submitReplay = await api(`/makeup-requests/${requestId}/submission`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': submitKey },
      body: { title: '补卡提交', text: '补卡内容：昨日阅读' },
    });
    assert(okEnvelope(submitReplay.json), `submit replay: ${JSON.stringify(submitReplay.json)}`);
    assert(submitReplay.json.data.submissionId === submissionId, 'submit idempotent id');

    const reApprove = await api(`/makeup-requests/${requestId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
      body: { comment: '同意补卡' },
    });
    assert(
      reApprove.status === 409 || reApprove.json.code === 'CONFLICT',
      `approve after completed: ${JSON.stringify(reApprove.json)}`,
    );
    r.pass('approve-submit', `submission=${submissionId}`);
  } catch (error) {
    r.fail('approve-submit', error.message);
  }

  try {
    const applyKey = idem('m4fe05-req2');
    const created = await api(`/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': applyKey },
      body: { targetDate: day2, reason: '另一天' },
    });
    assert(okEnvelope(created.json), `apply2: ${JSON.stringify(created.json)}`);
    const rejectId = created.json.data.id;

    const badReject = await api(`/makeup-requests/${rejectId}/reject`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      badReject.status === 400 || badReject.json.code === 'VALIDATION_FAILED',
      `reject without comment: ${JSON.stringify(badReject.json)}`,
    );

    const rejected = await api(`/makeup-requests/${rejectId}/reject`, {
      method: 'POST',
      token: owner.accessToken,
      body: { comment: '材料不足，请重新申请' },
    });
    assert(okEnvelope(rejected.json), `reject: ${JSON.stringify(rejected.json)}`);
    assert(rejected.json.data.status === 'REJECTED', `status=${rejected.json.data.status}`);
    assert(rejected.json.data.reviewComment, 'reviewComment');

    const submitRejected = await api(`/makeup-requests/${rejectId}/submission`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-sub-rej') },
      body: { title: '补卡提交', text: '不应提交' },
    });
    assert(
      submitRejected.status === 409 || submitRejected.json.code === 'CONFLICT',
      `submit after reject: ${JSON.stringify(submitRejected.json)}`,
    );

    const approveRejected = await api(`/makeup-requests/${rejectId}/approve`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(
      approveRejected.status === 409 || approveRejected.json.code === 'CONFLICT',
      `approve after reject: ${JSON.stringify(approveRejected.json)}`,
    );
    r.pass('reject-path', rejectId);
  } catch (error) {
    r.fail('reject-path', error.message);
  }

  try {
    const narrowed = await api(`/activities/${activityId}/makeup-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: defaultRuleBody({ requestWindowDays: 1, monthlyQuota: 2 }),
    });
    assert(okEnvelope(narrowed.json), `narrow window: ${JSON.stringify(narrowed.json)}`);

    const expired = await api(`/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-win') },
      body: { targetDate: dayFar, reason: '超窗口' },
    });
    assert(
      expired.status === 409 && expired.json.code === 'MAKEUP_WINDOW_EXPIRED',
      `window: ${JSON.stringify(expired.json)}`,
    );
    r.pass('window-expired', dayFar);
  } catch (error) {
    r.fail('window-expired', error.message);
  }

  try {
    const quotaRule = await api(`/activities/${activityId}/makeup-rule`, {
      method: 'PUT',
      token: owner.accessToken,
      body: defaultRuleBody({ requestWindowDays: 7, monthlyQuota: 1 }),
    });
    assert(okEnvelope(quotaRule.json), `quota rule: ${JSON.stringify(quotaRule.json)}`);

    const over = await api(`/activities/${activityId}/makeup-requests`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m4fe05-quota') },
      body: { targetDate: day3, reason: '超额' },
    });
    assert(
      over.status === 409 && over.json.code === 'MAKEUP_QUOTA_EXCEEDED',
      `quota: ${JSON.stringify(over.json)}`,
    );
    r.pass('quota-exceeded', day3);
  } catch (error) {
    r.fail('quota-exceeded', error.message);
  }

  process.exit(r.print('M4-FE-05') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
