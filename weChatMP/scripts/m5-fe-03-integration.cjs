/**
 * M5-FE-03 发起人汇总页本机接口联调。
 * 对齐前端 services/summary.ts、pages/summary 与后端 docs/summary-contract.md（M5-BE-05）。
 * 用法：node scripts/m5-fe-03-integration.cjs
 * 前置：API 已启动，Postgres 健康，local: 登录可用。
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  createGroup,
  okEnvelope,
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

/** Mirror services/summary.ts helpers used by the page. */
function validateSummaryRange(from, to) {
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return '请选择有效的起止日期';
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '日期无效';
  if (end < start) return '结束日期不能早于开始日期';
  const days = Math.floor((end - start) / 86_400_000) + 1;
  if (days > 366) return '查询区间最长 366 天';
  return '';
}

function shouldRequestMaskedPhone(userEnabled) {
  return userEnabled === true;
}

function summarizeOverviewMetrics(overview) {
  return [
    { key: 'participants', label: '参与人数', value: String(overview.participantCount) },
    { key: 'required', label: '应完成成员日', value: String(overview.requiredDays) },
    { key: 'completed', label: '已完成成员日', value: String(overview.completedDays) },
    {
      key: 'rate',
      label: '完成率',
      value: `${(Math.max(0, overview.completionRate) * 100).toFixed(2)}%`,
    },
    { key: 'submissions', label: '提交次数', value: String(overview.submissionCount) },
    { key: 'attachments', label: '附件数', value: String(overview.attachmentCount) },
    { key: 'streak', label: '最长连续', value: String(overview.maxStreak) },
  ];
}

function assertOverviewShape(overview, label) {
  assert(overview && typeof overview === 'object', `${label} missing`);
  for (const key of [
    'participantCount',
    'requiredDays',
    'completedDays',
    'completionRate',
    'submissionCount',
    'attachmentCount',
    'maxStreak',
  ]) {
    assert(typeof overview[key] === 'number', `${label}.${key} not number`);
  }
  assert(
    overview.completionRate >= 0 && overview.completionRate <= 1,
    `${label}.completionRate out of range`,
  );
}

async function main() {
  const r = createReporter();
  const today = shanghaiYmd(0);
  const from = shanghaiYmd(-2);
  const to = today;
  const q = `from=${from}&to=${to}&page=1&pageSize=20`;

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M5-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  let incompleteMember;
  let outsider;
  try {
    owner = await login(uid('m5fe03-owner'));
    member = await login(uid('m5fe03-member'));
    incompleteMember = await login(uid('m5fe03-inc'));
    outsider = await login(uid('m5fe03-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M5-FE-03') ? 0 : 1);
  }

  // FE 区间校验（页面 reload 前置）
  try {
    assert(validateSummaryRange(from, to) === '', 'valid range should pass');
    assert(/结束日期/.test(validateSummaryRange(to, from)), 'reversed range');
    assert(/366/.test(validateSummaryRange('2025-01-01', '2026-12-31')), 'over 366 days');
    assert(shouldRequestMaskedPhone(false) === false, 'phone default off');
    assert(shouldRequestMaskedPhone(true) === true, 'phone explicit on');
    r.pass('fe-range-phone-helpers', 'ok');
  } catch (error) {
    r.fail('fe-range-phone-helpers', error.message);
  }

  let groupId = '';
  let activityId = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'M5FE03汇总圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
      idem('m5fe03-group'),
    );
    groupId = group.id;

    for (const user of [member, incompleteMember]) {
      const apply = await api(`/groups/${groupId}/applications`, {
        method: 'POST',
        token: user.accessToken,
      });
      assert(apply.status === 200, `apply ${apply.status}`);
      const approve = await api(`/groups/${groupId}/applications/${apply.json.data.id}/approve`, {
        method: 'POST',
        token: owner.accessToken,
      });
      assert(approve.status === 200, `approve ${approve.status}`);
    }
    r.pass('seed-group', groupId);

    const startAt = new Date(Date.now() - 3 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe03-act') },
      body: {
        type: 'CHECKIN',
        title: 'M5FE03汇总活动',
        groupId,
        joinPolicy: 'DIRECT',
        startAt,
        rules: {
          frequencyType: 'DAILY',
          dailySubmissionLimit: 3,
          contentRule: {
            text: { enabled: true, required: false, maxLength: 5000 },
            image: { enabled: false },
            file: { enabled: false },
            minimumContentTypes: 1,
          },
          allowViewOthers: false,
        },
      },
    });
    assert(act.status === 201 && okEnvelope(act.json), `activity ${act.status}`);
    activityId = act.json.data.id;
    const publish = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200 && okEnvelope(publish.json), `publish ${publish.status}`);
    r.pass('publish-activity', activityId);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: activityId, maxUses: 20 },
    });
    assert(invite.status === 201, `invite ${invite.status}`);
    const code = invite.json.data.code;
    for (const user of [member, incompleteMember]) {
      const join = await api('/invites/join', {
        method: 'POST',
        token: user.accessToken,
        body: { code },
      });
      assert(join.status === 200, `join ${join.status} ${JSON.stringify(join.json)}`);
    }
    r.pass('members-join', 'ok');

    const ownerCheckin = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe03-chk-o') },
      body: { activityId, title: '联调打卡', text: '发起人汇总联调打卡' },
    });
    assert(
      (ownerCheckin.status === 200 || ownerCheckin.status === 201) && okEnvelope(ownerCheckin.json),
      `owner checkin ${ownerCheckin.status}`,
    );
    const memberCheckin = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe03-chk-m') },
      body: { activityId, title: '联调打卡', text: '成员汇总联调打卡' },
    });
    assert(
      (memberCheckin.status === 200 || memberCheckin.status === 201) &&
        okEnvelope(memberCheckin.json),
      `member checkin ${memberCheckin.status}`,
    );
    // incompleteMember intentionally skips check-in for incompleteOnly filter
    r.pass('seed-checkins', 'owner+member done, one incomplete');
  } catch (error) {
    r.fail('setup', error.message);
    process.exit(r.print('M5-FE-03') ? 0 : 1);
  }

  // 概览七项（发起人汇总首页）
  try {
    const res = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `overview ${res.status}`);
    const ov = res.json.data;
    assertOverviewShape(ov, 'overview');
    assert(ov.participantCount >= 3, `participantCount=${ov.participantCount}`);
    assert(ov.completedDays >= 2, `completedDays=${ov.completedDays}`);
    assert(ov.submissionCount >= 2, `submissionCount=${ov.submissionCount}`);
    const metrics = summarizeOverviewMetrics(ov);
    assert(metrics.length === 7, `metrics len ${metrics.length}`);
    assert(metrics.some((m) => m.label === '参与人数'), 'missing 参与人数');
    assert(metrics.some((m) => m.label === '完成率'), 'missing 完成率');
    r.pass(
      'overview-seven-metrics',
      `p=${ov.participantCount} c=${ov.completedDays} s=${ov.submissionCount} rate=${ov.completionRate}`,
    );
  } catch (error) {
    r.fail('overview-seven-metrics', error.message);
  }

  // 成员列表：分页、默认无手机号、排序、仅未完成
  try {
    const members = await api(
      `/activities/${activityId}/summaries/by-member?${q}&sort=COMPLETED_DESC`,
      { token: owner.accessToken },
    );
    assert(members.status === 200 && okEnvelope(members.json), `by-member ${members.status}`);
    const data = members.json.data;
    assert(Array.isArray(data.items), 'members items');
    assert(data.total >= 3, `member total ${data.total}`);
    assert(data.page === 1 && data.pageSize === 20, 'page meta');
    const first = data.items[0] || {};
    assert(!Object.prototype.hasOwnProperty.call(first, 'phoneMasked'), 'default no phoneMasked');
    for (const key of [
      'userId',
      'requiredDays',
      'completedDays',
      'submissionCount',
      'completionRate',
      'maxStreak',
      'attachmentCount',
    ]) {
      assert(key in first, `member missing ${key}`);
    }
    r.pass('by-member-default', `total=${data.total}`);

    const page1 = await api(
      `/activities/${activityId}/summaries/by-member?from=${from}&to=${to}&page=1&pageSize=1&sort=COMPLETED_DESC`,
      { token: owner.accessToken },
    );
    assert(page1.status === 200 && okEnvelope(page1.json), `page1 ${page1.status}`);
    assert(page1.json.data.items.length === 1, 'pageSize=1');
    assert(page1.json.data.total >= 3, 'paged total');
    const page2 = await api(
      `/activities/${activityId}/summaries/by-member?from=${from}&to=${to}&page=2&pageSize=1&sort=COMPLETED_DESC`,
      { token: owner.accessToken },
    );
    assert(page2.status === 200 && okEnvelope(page2.json), `page2 ${page2.status}`);
    assert(page2.json.data.items.length === 1, 'page2 size');
    assert(
      page1.json.data.items[0].userId !== page2.json.data.items[0].userId,
      'pagination should advance',
    );
    r.pass('by-member-pagination', 'page1!=page2');

    const byName = await api(
      `/activities/${activityId}/summaries/by-member?${q}&sort=NAME_ASC`,
      { token: owner.accessToken },
    );
    assert(byName.status === 200 && okEnvelope(byName.json), `NAME_ASC ${byName.status}`);
    assert(byName.json.data.total >= 3, 'NAME_ASC total');
    r.pass('by-member-sort-name', `total=${byName.json.data.total}`);

    const incomplete = await api(
      `/activities/${activityId}/summaries/by-member?${q}&incompleteOnly=true&sort=COMPLETED_ASC`,
      { token: owner.accessToken },
    );
    assert(
      incomplete.status === 200 && okEnvelope(incomplete.json),
      `incompleteOnly ${incomplete.status}`,
    );
    assert(incomplete.json.data.total >= 1, `incomplete total=${incomplete.json.data.total}`);
    assert(
      incomplete.json.data.items.every((row) => row.completedDays < row.requiredDays),
      'incompleteOnly leaked completed member',
    );
    r.pass('by-member-incomplete-only', `total=${incomplete.json.data.total}`);
  } catch (error) {
    r.fail('by-member', error.message);
  }

  // 脱敏手机号：有权可读；默认不请求；无权/非发起人 404
  try {
    const withPhone = await api(
      `/activities/${activityId}/summaries/by-member?${q}&includeMaskedPhone=true`,
      { token: owner.accessToken },
    );
    // 圈活动发起人若同时为圈主：通常 200；否则允许 403（FE 关闭开关并提示）
    assert(
      withPhone.status === 200 || withPhone.status === 403,
      `masked phone unexpected ${withPhone.status} ${JSON.stringify(withPhone.json)}`,
    );
    if (withPhone.status === 200) {
      const row = withPhone.json.data.items[0] || {};
      // 有权限时字段可出现（值可为 null）；无号码也不应泄露完整号
      if (row.phoneMasked != null) {
        assert(!/^\d{11}$/.test(String(row.phoneMasked)), 'must not leak full phone');
      }
    }
    r.pass('include-masked-phone-owner', `${withPhone.status}:${withPhone.json.code || 'OK'}`);

    const memberPhone = await api(
      `/activities/${activityId}/summaries/by-member?${q}&includeMaskedPhone=true`,
      { token: member.accessToken },
    );
    assert(
      memberPhone.status === 404 || memberPhone.status === 403,
      `member phone expected 404/403 got ${memberPhone.status}`,
    );
    r.pass('forbid-member-masked-phone', memberPhone.json.code || String(memberPhone.status));
  } catch (error) {
    r.fail('masked-phone', error.message);
  }

  // 日期汇总
  try {
    const byDate = await api(
      `/activities/${activityId}/summaries/by-date?${q}&sort=DATE_DESC`,
      { token: owner.accessToken },
    );
    assert(byDate.status === 200 && okEnvelope(byDate.json), `by-date ${byDate.status}`);
    const data = byDate.json.data;
    assert(Array.isArray(data.items) && data.total >= 1, `date total=${data.total}`);
    const row = data.items.find((item) => item.date === today) || data.items[0];
    for (const key of [
      'date',
      'requiredMembers',
      'completedMembers',
      'incompleteMembers',
      'submissionCount',
      'attachmentCount',
      'completionRate',
    ]) {
      assert(key in row, `date row missing ${key}`);
    }
    assert(row.completedMembers >= 1, `completedMembers=${row.completedMembers}`);
    r.pass('by-date', `total=${data.total} todayCompleted=${row.completedMembers}`);
  } catch (error) {
    r.fail('by-date', error.message);
  }

  // 文本名单（服务端生成，前端仅复制）
  try {
    const text = await api(`/activities/${activityId}/summaries/text`, {
      method: 'POST',
      token: owner.accessToken,
      body: { date: today, maxNames: 10 },
    });
    assert(
      (text.status === 200 || text.status === 201) && okEnvelope(text.json),
      `text ${text.status} ${JSON.stringify(text.json)}`,
    );
    assert(typeof text.json.data.text === 'string', 'text missing');
    assert(typeof text.json.data.omittedCount === 'number', 'omittedCount');
    assert(typeof text.json.data.incompleteCount === 'number', 'incompleteCount');
    assert(text.json.data.incompleteCount >= 1, 'expected at least one incomplete');
    r.pass(
      'text-summary',
      `incomplete=${text.json.data.incompleteCount} omitted=${text.json.data.omittedCount}`,
    );

    const badMax = await api(`/activities/${activityId}/summaries/text`, {
      method: 'POST',
      token: owner.accessToken,
      body: { date: today, maxNames: 31 },
    });
    assert(badMax.status === 400, `maxNames 31 expected 400 got ${badMax.status}`);
    r.pass('text-maxNames-validation', badMax.json.code || 'VALIDATION_FAILED');
  } catch (error) {
    r.fail('text-summary', error.message);
  }

  // 圈子活动横向汇总（圈管入口）
  try {
    const byActivity = await api(`/groups/${groupId}/summaries/by-activity?${q}`, {
      token: owner.accessToken,
    });
    assert(byActivity.status === 200 && okEnvelope(byActivity.json), `by-activity ${byActivity.status}`);
    const items = byActivity.json.data.items || [];
    const hit = items.find((item) => item.activityId === activityId);
    assert(hit, 'activity missing in group summary');
    assert(!Object.prototype.hasOwnProperty.call(hit, 'phoneMasked'), 'group row must not leak phone');
    for (const key of [
      'title',
      'requiredDays',
      'completedDays',
      'completionRate',
      'submissionCount',
      'participantCount',
    ]) {
      assert(key in hit, `activity row missing ${key}`);
    }
    r.pass('by-activity-group', `total=${byActivity.json.data.total}`);

    const memberGroup = await api(`/groups/${groupId}/summaries/by-activity?${q}`, {
      token: member.accessToken,
    });
    // 普通成员非 OWNER/ADMIN → 404
    assert(
      memberGroup.status === 404 || memberGroup.status === 403,
      `member group summary expected 404/403 got ${memberGroup.status}`,
    );
    r.pass('forbid-member-group-summary', memberGroup.json.code || String(memberGroup.status));
  } catch (error) {
    r.fail('by-activity', error.message);
  }

  // 预设保存 / 幂等 / 冲突 / 列表（FE 应用预设恢复区间与维度）
  try {
    const presetName = `FE03成员预设-${Date.now().toString(16)}`;
    const presetBody = {
      scopeType: 'ACTIVITY',
      scopeId: activityId,
      name: presetName,
      dimension: 'MEMBER',
      fields: ['NICKNAME', 'COMPLETED_DAYS', 'SUBMISSION_COUNT', 'COMPLETION_RATE', 'MAX_STREAK'],
      filters: { from, to, incompleteOnly: true },
      sort: 'COMPLETED_DESC',
    };
    const saved = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: presetBody,
    });
    assert(
      (saved.status === 200 || saved.status === 201) && okEnvelope(saved.json),
      `preset save ${saved.status} ${JSON.stringify(saved.json)}`,
    );
    const presetId = saved.json.data.id;
    assert(saved.json.data.dimension === 'MEMBER', 'dimension');
    assert(saved.json.data.filters?.incompleteOnly === true, 'filters.incompleteOnly');
    r.pass('preset-save', presetId);

    const replay = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: presetBody,
    });
    assert(
      (replay.status === 200 || replay.status === 201) &&
        okEnvelope(replay.json) &&
        replay.json.data.id === presetId,
      `preset idempotent ${replay.status}`,
    );
    r.pass('preset-idempotent', replay.json.data.id);

    const conflict = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: { ...presetBody, fields: ['NICKNAME', 'COMPLETION_RATE'] },
    });
    assert(conflict.status === 409, `preset conflict expected 409 got ${conflict.status}`);
    r.pass('preset-conflict', conflict.json.code || 'CONFLICT');

    const list = await api(
      `/summary-presets?scopeType=ACTIVITY&scopeId=${activityId}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(list.status === 200 && okEnvelope(list.json), `preset list ${list.status}`);
    const found = (list.json.data.items || []).find((item) => item.id === presetId);
    assert(found, 'preset missing in list');
    assert(found.filters?.from === from && found.filters?.to === to, 'preset range restore');
    r.pass('preset-list-restore', `total=${list.json.data.total}`);

    const groupPreset = await api('/summary-presets', {
      method: 'POST',
      token: owner.accessToken,
      body: {
        scopeType: 'GROUP',
        scopeId: groupId,
        name: `FE03圈预设-${Date.now().toString(16)}`,
        dimension: 'ACTIVITY',
        fields: ['COMPLETED_DAYS', 'SUBMISSION_COUNT', 'COMPLETION_RATE'],
        filters: { from, to },
      },
    });
    assert(
      (groupPreset.status === 200 || groupPreset.status === 201) && okEnvelope(groupPreset.json),
      `group preset ${groupPreset.status} ${JSON.stringify(groupPreset.json)}`,
    );
    r.pass('preset-group-activity', groupPreset.json.data.id);
  } catch (error) {
    r.fail('presets', error.message);
  }

  // 权限与校验：非发起人/局外人不可见；非法区间 400；未登录 401
  try {
    const outsiderOv = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: outsider.accessToken,
    });
    assert(
      outsiderOv.status === 404 || outsiderOv.status === 403,
      `outsider overview expected 404/403 got ${outsiderOv.status}`,
    );
    r.pass('forbid-outsider-overview', outsiderOv.json.code || String(outsiderOv.status));

    const memberOv = await api(`/activities/${activityId}/summaries/overview?${q}`, {
      token: member.accessToken,
    });
    assert(
      memberOv.status === 404 || memberOv.status === 403,
      `member overview expected 404/403 got ${memberOv.status}`,
    );
    r.pass('forbid-member-overview', memberOv.json.code || String(memberOv.status));

    const badRange = await api(
      `/activities/${activityId}/summaries/overview?from=bad&to=${to}`,
      { token: owner.accessToken },
    );
    assert(badRange.status === 400, `bad range expected 400 got ${badRange.status}`);
    r.pass('validation-bad-range', badRange.json.code || 'VALIDATION_FAILED');

    const unauth = await api(`/activities/${activityId}/summaries/overview?${q}`);
    assert(unauth.status === 401, `unauth expected 401 got ${unauth.status}`);
    r.pass('unauth-session', unauth.json.code || 'SESSION_INVALID');
  } catch (error) {
    r.fail('auth-validation', error.message);
  }

  process.exit(r.print('M5-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
