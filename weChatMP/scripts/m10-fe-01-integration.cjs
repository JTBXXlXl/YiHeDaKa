/**
 * M10-FE-01 圈子五维排行本机联调。
 * 对齐 services/leaderboard.ts 与 backend/docs/group-leaderboard-contract.md（M10-BE-03）。
 * 用法：node scripts/m10-fe-01-integration.cjs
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

function toIsoWeekPeriod(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function toMonthPeriod(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M10-FE-01') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m10fe01-owner'));
    member = await login(uid('m10fe01-member'));
    outsider = await login(uid('m10fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M10-FE-01') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  const week = toIsoWeekPeriod();
  const month = toMonthPeriod();

  try {
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe01-g') },
      body: {
        name: 'M10FE01五维圈',
        description: 'five metrics',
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
    assert(
      okEnvelope(join.json) || join.status === 200 || join.status === 201,
      `join: ${JSON.stringify(join.json)}`,
    );

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M10FE01五维活动',
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: checkinRules(),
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
    r.pass('group-activity-ready', groupId);
  } catch (error) {
    r.fail('group-activity-ready', error.message);
    process.exit(r.print('M10-FE-01') ? 0 : 1);
  }

  try {
    const checkin = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m10fe01-ck') },
      body: { activityId, title: '联调打卡', text: '五维联调打卡',
      },
    });
    assert(okEnvelope(checkin.json), `checkin: ${JSON.stringify(checkin.json)}`);

    const weekBoard = await api(
      `/groups/${groupId}/leaderboards?metric=WEEKLY_CHECKIN&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(weekBoard.json), `weekly: ${JSON.stringify(weekBoard.json)}`);
    assert(weekBoard.json.data.metric === 'WEEKLY_CHECKIN', 'weekly metric');
    assert(typeof weekBoard.json.data.metricVersion === 'number', 'metricVersion');

    const monthBoard = await api(
      `/groups/${groupId}/leaderboards?metric=MONTHLY_CHECKIN&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(monthBoard.json), `monthly: ${JSON.stringify(monthBoard.json)}`);
    assert(monthBoard.json.data.metric === 'MONTHLY_CHECKIN', 'monthly metric');
    r.pass('completed-days', `week=${week} month=${month}`);
  } catch (error) {
    r.fail('completed-days', error.message);
  }

  try {
    for (const metric of ['BOOK_COUNT', 'RECORDING_COUNT', 'RECORDING_DURATION']) {
      const weekHit = await api(
        `/groups/${groupId}/leaderboards?metric=${metric}&period=${encodeURIComponent(week)}&page=1&pageSize=20`,
        { token: owner.accessToken },
      );
      assert(okEnvelope(weekHit.json), `${metric} week: ${JSON.stringify(weekHit.json)}`);
      assert(weekHit.json.data.metric === metric, `${metric} week metric`);
      assert(weekHit.json.data.periodType === 'WEEK', `${metric} week periodType`);
      assert(Array.isArray(weekHit.json.data.items), `${metric} week items`);

      const monthHit = await api(
        `/groups/${groupId}/leaderboards?metric=${metric}&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
        { token: owner.accessToken },
      );
      assert(okEnvelope(monthHit.json), `${metric} month: ${JSON.stringify(monthHit.json)}`);
      assert(monthHit.json.data.metric === metric, `${metric} month metric`);
      assert(monthHit.json.data.periodType === 'MONTH', `${metric} month periodType`);
    }

    const duration = await api(
      `/groups/${groupId}/leaderboards?metric=RECORDING_DURATION&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(okEnvelope(duration.json), `duration board: ${JSON.stringify(duration.json)}`);
    for (const item of duration.json.data.items || []) {
      assert(
        typeof item.value === 'string' || typeof item.value === 'number',
        `duration value type=${typeof item.value}`,
      );
      if (typeof item.value === 'string') {
        assert(/^\d+$/.test(item.value), `duration decimal string=${item.value}`);
      }
    }
    r.pass('expanded-metrics', 'BOOK_COUNT / RECORDING_COUNT / RECORDING_DURATION');
  } catch (error) {
    r.fail('expanded-metrics', error.message);
  }

  try {
    const denied = await api(
      `/groups/${groupId}/leaderboards?metric=BOOK_COUNT&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: outsider.accessToken },
    );
    assert(
      denied.status === 403 ||
        denied.status === 404 ||
        denied.json.code === 'FORBIDDEN' ||
        denied.json.code === 'RESOURCE_NOT_FOUND',
      `outsider denied: ${JSON.stringify(denied.json)}`,
    );

    const invalid = await api(
      `/groups/${groupId}/leaderboards?metric=NOT_A_METRIC&period=${encodeURIComponent(month)}&page=1&pageSize=20`,
      { token: owner.accessToken },
    );
    assert(
      invalid.status === 400 || invalid.json.code === 'VALIDATION_FAILED',
      `invalid metric: ${JSON.stringify(invalid.json)}`,
    );
    r.pass('acl-and-validation', 'outsider 403 + invalid metric 400');
  } catch (error) {
    r.fail('acl-and-validation', error.message);
  }

  try {
    const emptyWeek = toIsoWeekPeriod(new Date(Date.now() - 21 * 86400000));
    const emptyBoard = await api(
      `/groups/${groupId}/leaderboards?metric=BOOK_COUNT&period=${encodeURIComponent(emptyWeek)}&page=1&pageSize=20`,
      { token: member.accessToken },
    );
    assert(okEnvelope(emptyBoard.json), `empty: ${JSON.stringify(emptyBoard.json)}`);
    assert(Array.isArray(emptyBoard.json.data.items), 'empty items');
    r.pass('empty-period', `period=${emptyWeek}`);
  } catch (error) {
    r.fail('empty-period', error.message);
  }

  process.exit(r.print('M10-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
