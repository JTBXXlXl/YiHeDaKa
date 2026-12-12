/**
 * M10-SLICE-01 完成日单维排行本机联调。
 * 对齐 services/leaderboard.ts 与增量需求 B.3 / 后续 M10-BE-03：
 *   GET /groups/:groupId/leaderboards?metric=WEEKLY_CHECKIN|MONTHLY_CHECKIN&period=
 * 用法：node scripts/m10-slice-01-integration.cjs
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

function toMonthPeriod(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function toIsoWeekPeriod(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M10-SLICE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m10s01-owner'));
    member = await login(uid('m10s01-member'));
    outsider = await login(uid('m10s01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M10-SLICE-01') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10s01-g') },
      body: {
        name: 'M10S01完成日圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;
    const join = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(join.json) || join.status === 200 || join.status === 201, `join: ${JSON.stringify(join.json)}`);

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10s01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M10S01圈子打卡',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), dailySubmissionLimit: 2 },
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const ck = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10s01-ck') },
      body: { activityId, title: '联调打卡', text: '完成日种子' },
    });
    assert(okEnvelope(ck.json), `checkin: ${JSON.stringify(ck.json)}`);
    const again = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10s01-ck2') },
      body: { activityId, title: '联调打卡', text: '同日第二次' },
    });
    assert(okEnvelope(again.json), `second checkin: ${JSON.stringify(again.json)}`);
    r.pass('seed-group-checkin', `${ck.json.data.id} again=${again.json.data.id}`);
    globalThis.sliceCheckins = [ck.json.data.id, again.json.data.id];
  } catch (error) {
    r.fail('seed-group-checkin', error.message);
    process.exit(r.print('M10-SLICE-01') ? 0 : 1);
  }

  const week = toIsoWeekPeriod();
  const month = toMonthPeriod();

  try {
    const weekBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(weekBoard.status === 200 && okEnvelope(weekBoard.json), `week: ${JSON.stringify(weekBoard.json)}`);
    const data = weekBoard.json.data;
    assert(data.metric === 'WEEKLY_CHECKIN', `metric=${data.metric}`);
    assert(data.periodType === 'WEEK', `periodType=${data.periodType}`);
    assert(data.period === week, `period=${data.period}`);
    assert(typeof data.metricVersion === 'number', 'metricVersion required');
    assert(Array.isArray(data.items), 'items array');
    const me = (data.items || []).find((row) => row.userId === owner.user.id);
    assert(me, 'owner missing from week board after checkin');
    // 同日两次有效提交只计 1 完成日。
    assert(me.value === 1, `same-day completed days expected 1 got ${me.value}`);
    assert(typeof me.rank === 'number' && me.rank >= 1, `rank=${me.rank}`);
    assert(typeof me.tied === 'boolean', 'tied required');
    r.pass('week-board', `total=${data.total} version=${data.metricVersion} value=${me.value}`);
  } catch (error) {
    r.fail('week-board', error.message);
  }

  try {
    const monthBoard = await api(
      `/groups/${groupId}/leaderboards?metric=MONTHLY_CHECKIN&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(monthBoard.status === 200 && okEnvelope(monthBoard.json), `month: ${JSON.stringify(monthBoard.json)}`);
    const data = monthBoard.json.data;
    assert(data.metric === 'MONTHLY_CHECKIN', 'month metric');
    assert(data.periodType === 'MONTH', `periodType=${data.periodType}`);
    assert(data.period === month, `period=${data.period}`);
    const me = (data.items || []).find((row) => row.userId === owner.user.id);
    assert(me && me.value === 1, `month owner value=${me?.value}`);
    r.pass('month-board', `total=${data.total} value=${me.value}`);
  } catch (error) {
    r.fail('month-board', error.message);
  }

  try {
    for (const [index, id] of globalThis.sliceCheckins.entries()) {
      const voided = await api(`/checkins/${id}/void`, {
        method: 'POST',
        token: owner.accessToken,
        headers: { 'Idempotency-Key': idem(`m10s01-void-${index}`) },
        body: { reason: '排行榜作废回落验收' },
      });
      assert(okEnvelope(voided.json), `void: ${JSON.stringify(voided.json)}`);
    }
    const after = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(after.json), `after void: ${JSON.stringify(after.json)}`);
    assert(!after.json.data.items.some((row) => row.userId === owner.user.id), 'void must remove day');
    r.pass('void-falls-back', 'completed day removed');
  } catch (error) {
    r.fail('void-falls-back', error.message);
  }

  // 空周期：上周无数据时 items 为空且不报错（对齐空态文案数据源）
  try {
    const prevWeek = toIsoWeekPeriod(new Date(Date.now() - 14 * 86400000));
    const emptyBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(prevWeek)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(emptyBoard.status === 200 && okEnvelope(emptyBoard.json), `empty week: ${JSON.stringify(emptyBoard.json)}`);
    assert(Array.isArray(emptyBoard.json.data.items), 'empty items array');
    assert(
      emptyBoard.json.data.total === 0 || emptyBoard.json.data.items.length === 0,
      `expected empty prev week got total=${emptyBoard.json.data.total}`,
    );
    r.pass('empty-period', `period=${prevWeek}`);
  } catch (error) {
    r.fail('empty-period', error.message);
  }

  try {
    const expandedMetric = await api(
      `/groups/${groupId}/leaderboards?metric=BOOK_COUNT&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    // M10-BE-03 adds the metric without changing the completed-day slice.
    assert(
      expandedMetric.status === 200 && expandedMetric.json.data?.metric === 'BOOK_COUNT',
      `unexpected BOOK_COUNT: ${JSON.stringify(expandedMetric.json)}`,
    );
    r.pass('expanded-metric-compatible', `total=${expandedMetric.json.data.total}`);
  } catch (error) {
    r.fail('expanded-metric-compatible', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: outsider.accessToken },
    );
    assert(
      denied.status === 403 ||
        denied.status === 404 ||
        denied.json.code === 'FORBIDDEN' ||
        denied.json.code === 'RESOURCE_NOT_FOUND',
      `outsider: ${JSON.stringify(denied.json)}`,
    );
    r.pass('outsider-denied', denied.json.code || String(denied.status));
  } catch (error) {
    r.fail('outsider-denied', error.message);
  }

  process.exit(r.print('M10-SLICE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
