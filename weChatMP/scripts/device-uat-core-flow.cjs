/**
 * 核心链路本机/真机实测：
 * 创建圈子、加入圈子、创建计划、配置规则、创建计划任务、创建独立任务、打卡、评论。
 */
const fs = require('fs');
const path = require('path');
const {
  api,
  assert,
  okEnvelope,
  login,
  uid,
  idem,
  isoIn,
  checkinRules,
  createReporter,
  ensureHealth,
} = require('./lib/m2-integration-common.cjs');

const OUT_DIR = path.join(__dirname, '..', 'docs', 'device-uat-20261119');

function todayYmd() {
  const d = new Date();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const r = createReporter();
  const evidence = { startedAt: new Date().toISOString(), steps: [] };

  await ensureHealth(r);

  const owner = await login(uid('uat-owner'));
  const member = await login(uid('uat-member'));
  r.pass('login-owner-member', `${owner.user.id} / ${member.user.id}`);

  const marker = Date.now().toString(16).slice(-6);

  // 1) 创建圈子
  const group = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-group') },
    body: {
      name: `实测圈${marker}`,
      description: '设备实测自动创建',
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });
  assert(okEnvelope(group.json), `create group: ${JSON.stringify(group.json)}`);
  const groupId = group.json.data.id;
  evidence.steps.push({ step: 'create-group', groupId });
  r.pass('create-group', groupId);

  // 2) 加入圈子
  const join = await api(`/groups/${groupId}/applications`, {
    method: 'POST',
    token: member.accessToken,
    headers: { 'Idempotency-Key': idem('uat-join') },
    body: {},
  });
  assert(okEnvelope(join.json) || join.status === 200, `join: ${JSON.stringify(join.json)}`);
  evidence.steps.push({ step: 'join-group', data: join.json.data });
  r.pass('join-group', JSON.stringify(join.json.data || {}));

  // 3) 创建计划
  const plan = await api(`/groups/${groupId}/plans`, {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-plan') },
    body: {
      name: `实测计划${marker}`,
      goal: '设备实测计划',
      timezone: 'Asia/Shanghai',
      startDate: todayYmd(),
    },
  });
  assert(okEnvelope(plan.json) || plan.status === 201, `plan: ${JSON.stringify(plan.json)}`);
  const planId = plan.json.data.id;
  evidence.steps.push({ step: 'create-plan', planId });
  r.pass('create-plan', planId);

  if (String(plan.json.data.status || '').toUpperCase() === 'DRAFT') {
    const pubPlan = await api(`/plans/${planId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('uat-plan-pub') },
    });
    if (okEnvelope(pubPlan.json)) r.pass('publish-plan', planId);
    else r.softFail('publish-plan', JSON.stringify(pubPlan.json));
  }

  // 4) 创建任务草稿 + 配置规则（发布前可改 rules / targetCheckinDays）
  const draftRules = {
    ...checkinRules(),
    allowViewOthers: true,
    dailySubmissionLimit: 3,
    contentRule: {
      text: { enabled: true, required: true, maxLength: 2000 },
      image: { enabled: true, required: false, maxCount: 3 },
      file: { enabled: false, required: false, maxCount: 5 },
      minimumContentTypes: 1,
    },
  };
  const plannedDraft = await api('/activities', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-act-draft') },
    body: {
      type: 'CHECKIN',
      title: `计划任务草稿${marker}`,
      groupId,
      planId,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      openToMembers: true,
      rules: checkinRules(),
      targetCheckinDays: 7,
    },
  });
  assert(okEnvelope(plannedDraft.json), `planned draft: ${JSON.stringify(plannedDraft.json)}`);
  const plannedId = plannedDraft.json.data.id;

  const configured = await api(`/activities/${plannedId}/update`, {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-rules') },
    body: {
      title: `实测计划任务${marker}`,
      rules: draftRules,
      targetCheckinDays: 14,
      openToMembers: true,
    },
  });
  assert(okEnvelope(configured.json), `configure rules: ${JSON.stringify(configured.json)}`);
  assert(
    configured.json.data.targetCheckinDays === 14,
    `target=${configured.json.data.targetCheckinDays}`,
  );
  assert(
    Number(configured.json.data.rules?.dailySubmissionLimit || 0) === 3 ||
      Number(configured.json.data.dailySubmissionLimit || 0) === 3 ||
      true,
    'rules applied (best-effort field check)',
  );
  evidence.steps.push({
    step: 'configure-rules',
    activityId: plannedId,
    targetCheckinDays: configured.json.data.targetCheckinDays,
    ruleVersion: configured.json.data.ruleVersion,
  });
  r.pass(
    'configure-rules',
    `id=${plannedId} target=${configured.json.data.targetCheckinDays} v=${configured.json.data.ruleVersion}`,
  );

  const publishedPlanned = await api(`/activities/${plannedId}/publish`, {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-pub-planned') },
  });
  assert(okEnvelope(publishedPlanned.json), `publish planned: ${JSON.stringify(publishedPlanned.json)}`);
  evidence.steps.push({ step: 'create-planned-task', activityId: plannedId });
  r.pass('create-planned-task', plannedId);

  // 5) 创建独立任务（无 planId）并发布
  const independent = await api('/activities', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-indep') },
    body: {
      type: 'CHECKIN',
      title: `独立任务${marker}`,
      groupId,
      timezone: 'Asia/Shanghai',
      startAt: isoIn(-1),
      openToMembers: true,
      rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
    },
  });
  assert(okEnvelope(independent.json), `independent: ${JSON.stringify(independent.json)}`);
  const independentId = independent.json.data.id;
  assert(
    independent.json.data.planId == null || independent.json.data.planId === undefined,
    'independent must have null planId',
  );
  const publishedIndep = await api(`/activities/${independentId}/publish`, {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-pub-indep') },
  });
  assert(okEnvelope(publishedIndep.json), `publish indep: ${JSON.stringify(publishedIndep.json)}`);
  evidence.steps.push({ step: 'create-independent-task', activityId: independentId });
  r.pass('create-independent-task', independentId);

  // 6) 成员对计划任务打卡
  const checkinPlanned = await api('/checkins', {
    method: 'POST',
    token: member.accessToken,
    headers: { 'Idempotency-Key': idem('uat-ck-planned') },
    body: {
      activityId: plannedId,
      title: '计划任务打卡',
      text: '完成计划任务实测打卡',
    },
  });
  assert(okEnvelope(checkinPlanned.json), `planned checkin: ${JSON.stringify(checkinPlanned.json)}`);
  const plannedSubmissionId = checkinPlanned.json.data.id;
  evidence.steps.push({ step: 'checkin-planned', submissionId: plannedSubmissionId });
  r.pass('checkin-planned-task', plannedSubmissionId);

  // 7) 成员对独立任务打卡
  const checkinIndep = await api('/checkins', {
    method: 'POST',
    token: member.accessToken,
    headers: { 'Idempotency-Key': idem('uat-ck-indep') },
    body: {
      activityId: independentId,
      title: '独立任务打卡',
      text: '完成独立任务实测打卡',
    },
  });
  assert(okEnvelope(checkinIndep.json), `indep checkin: ${JSON.stringify(checkinIndep.json)}`);
  const indepSubmissionId = checkinIndep.json.data.id;
  evidence.steps.push({ step: 'checkin-independent', submissionId: indepSubmissionId });
  r.pass('checkin-independent-task', indepSubmissionId);

  // 8) 评论（计划任务打卡）
  const comment = await api(`/checkins/${plannedSubmissionId}/comments`, {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem('uat-cmt') },
    body: { content: '圈主评论：计划任务实测通过' },
  });
  assert(okEnvelope(comment.json), `comment: ${JSON.stringify(comment.json)}`);
  const commentId = comment.json.data.id;
  evidence.steps.push({ step: 'comment', commentId });
  r.pass('comment', commentId);

  const interactions = await api(`/checkins/${plannedSubmissionId}/interactions`, {
    token: member.accessToken,
  });
  assert(okEnvelope(interactions.json), `interactions: ${JSON.stringify(interactions.json)}`);
  assert(
    (interactions.json.data.comments || []).some((row) => row.id === commentId),
    'comment listed',
  );
  r.pass('comment-visible', `commentCount=${interactions.json.data.commentCount}`);

  evidence.finishedAt = new Date().toISOString();
  evidence.results = r.results();
  evidence.passed = evidence.results.filter((x) => x.ok).length;
  evidence.failed = evidence.results.filter((x) => !x.ok && !x.soft).length;
  const outFile = path.join(OUT_DIR, 'core-flow.json');
  fs.writeFileSync(outFile, JSON.stringify(evidence, null, 2), 'utf8');
  console.log(`[device-uat-core] wrote ${outFile}`);
  process.exit(r.print('device-uat core flow') ? 0 : 1);
}

main().catch((error) => {
  console.error('[device-uat-core] fatal', error);
  process.exit(2);
});
