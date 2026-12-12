/**
 * M5-FE-01 历史月视图本机接口联调。
 * 对齐前端 services/statistics.ts、pages/history 与后端 docs/statistics-query-contract.md。
 * 用法：node scripts/m5-fe-01-integration.cjs
 * 前置：API 已启动，Postgres 健康，local: 登录可用；日事实与提交同事务更新。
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
  sleep,
} = require('./lib/m2-integration-common.cjs');

function shanghaiParts(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/** Mirror services/statistics.ts buildMonthGrid weekend alignment (Sun-first). */
function buildMonthGrid(year, month, days) {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const first = new Date(year, month - 1, 1);
  const dim = daysInMonth(year, month);
  const lead = first.getDay();
  const cells = [];
  for (let i = 0; i < lead; i += 1) {
    cells.push({ date: '', selectable: false });
  }
  for (let day = 1; day <= dim; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ date, selectable: true, status: byDate.get(date)?.status || 'NO_REQUIREMENT' });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: '', selectable: false });
  }
  return cells;
}

function assertSummaryShape(summary, label) {
  assert(summary && typeof summary === 'object', `${label} missing summary`);
  for (const key of ['requiredDays', 'completedDays', 'completionRate', 'submissionCount', 'maxStreak']) {
    assert(typeof summary[key] === 'number', `${label}.${key} not number`);
  }
  assert(summary.completionRate >= 0 && summary.completionRate <= 1, `${label}.completionRate out of range`);
}

async function main() {
  const r = createReporter();
  const now = shanghaiParts(0);
  const dim = daysInMonth(now.year, now.month);

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M5-FE-01') ? 0 : 1);
  }

  let owner;
  let outsider;
  try {
    owner = await login(uid('m5fe01-owner'));
    outsider = await login(uid('m5fe01-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M5-FE-01') ? 0 : 1);
  }

  let activityId = '';
  let targetDate = now.ymd;
  let submissionId = '';

  try {
    const startAt = new Date(Date.now() - 3 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe01-act') },
      body: {
        type: 'CHECKIN',
        title: 'M5FE01月历活动',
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
    assert(act.status === 201 && okEnvelope(act.json), `create act ${act.status} ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;

    const publish = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200 && okEnvelope(publish.json), `publish ${publish.status}`);
    r.pass('publish-activity', activityId);

    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe01-ck') },
      body: { activityId, title: '联调打卡', text: 'M5FE01月历提交' },
    });
    assert(
      (created.status === 200 || created.status === 201) && okEnvelope(created.json),
      `checkin ${created.status} ${JSON.stringify(created.json)}`,
    );
    submissionId = created.json.data.id;
    targetDate = created.json.data.targetDate || now.ymd;
    r.pass('checkin-create', `${submissionId} date=${targetDate}`);
  } catch (error) {
    r.fail('seed-activity-checkin', error.message);
    process.exit(r.print('M5-FE-01') ? 0 : 1);
  }

  // 月历主路径（全部活动，对齐 FE 不传 activityId）
  let monthAll;
  try {
    const res = await api(`/statistics/calendar/month?year=${now.year}&month=${now.month}`, {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `month all ${res.status} ${JSON.stringify(res.json)}`);
    monthAll = res.json.data;
    assert(monthAll.year === now.year && monthAll.month === now.month, 'year/month mismatch');
    assert(Array.isArray(monthAll.days) && monthAll.days.length === dim, `days len ${monthAll.days?.length} != ${dim}`);
    assertSummaryShape(monthAll.summary, 'all.summary');

    const statuses = new Set(monthAll.days.map((d) => d.status));
    for (const s of statuses) {
      assert(['NO_REQUIREMENT', 'INCOMPLETE', 'COMPLETED'].includes(s), `unknown status ${s}`);
    }

    const todayRow = monthAll.days.find((d) => d.date === targetDate);
    assert(todayRow, `missing day ${targetDate}`);
    assert(todayRow.status === 'COMPLETED', `today status=${todayRow.status}`);
    assert(todayRow.submissionCount >= 1, `today submissionCount=${todayRow.submissionCount}`);
    assert(monthAll.summary.completedDays >= 1, `completedDays=${monthAll.summary.completedDays}`);
    assert(monthAll.summary.submissionCount >= 1, `submissionCount=${monthAll.summary.submissionCount}`);

    const grid = buildMonthGrid(monthAll.year, monthAll.month, monthAll.days);
    assert(grid.length % 7 === 0, `grid not week-aligned ${grid.length}`);
    assert(grid.filter((c) => c.selectable).length === dim, 'grid selectable days mismatch');
    r.pass(
      'month-calendar-all',
      `days=${dim} completed=${monthAll.summary.completedDays} rate=${monthAll.summary.completionRate} grid=${grid.length}`,
    );
  } catch (error) {
    r.fail('month-calendar-all', error.message);
  }

  // 按活动筛选（FE 选中具体活动）
  try {
    const res = await api(
      `/statistics/calendar/month?year=${now.year}&month=${now.month}&activityId=${activityId}`,
      { token: owner.accessToken },
    );
    assert(res.status === 200 && okEnvelope(res.json), `month act ${res.status} ${JSON.stringify(res.json)}`);
    const data = res.json.data;
    assert(data.days.length === dim, 'activity filter days length');
    assertSummaryShape(data.summary, 'act.summary');
    const todayRow = data.days.find((d) => d.date === targetDate);
    assert(todayRow?.status === 'COMPLETED', `act today status=${todayRow?.status}`);
    r.pass('month-calendar-activity', `activityId=${activityId}`);
  } catch (error) {
    r.fail('month-calendar-activity', error.message);
  }

  // 跨月：上月格子齐全（可能无完成日）
  try {
    const prevMonth = now.month === 1 ? 12 : now.month - 1;
    const prevYear = now.month === 1 ? now.year - 1 : now.year;
    const prevDim = daysInMonth(prevYear, prevMonth);
    const res = await api(`/statistics/calendar/month?year=${prevYear}&month=${prevMonth}`, {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `prev month ${res.status} ${JSON.stringify(res.json)}`);
    assert(res.json.data.days.length === prevDim, `prev days ${res.json.data.days.length}`);
    assertSummaryShape(res.json.data.summary, 'prev.summary');
    const grid = buildMonthGrid(prevYear, prevMonth, res.json.data.days);
    assert(grid.length % 7 === 0, 'prev grid weeks');
    r.pass('month-calendar-prev', `${prevYear}-${String(prevMonth).padStart(2, '0')} days=${prevDim}`);
  } catch (error) {
    r.fail('month-calendar-prev', error.message);
  }

  // 非法参数 → VALIDATION_FAILED（对齐 mapStatisticsError）
  try {
    const badMonth = await api(`/statistics/calendar/month?year=${now.year}&month=13`, {
      token: owner.accessToken,
    });
    assert(badMonth.status === 400, `month=13 expected 400 got ${badMonth.status}`);
    assert(
      badMonth.json.code === 'VALIDATION_FAILED' || badMonth.json.errorCode === 'VALIDATION_FAILED',
      `code=${badMonth.json.code}`,
    );
    r.pass('reject-invalid-month', badMonth.json.code || badMonth.json.message);

    const badYear = await api(`/statistics/calendar/month?year=1800&month=1`, {
      token: owner.accessToken,
    });
    assert(badYear.status === 400, `year=1800 expected 400 got ${badYear.status}`);
    r.pass('reject-invalid-year', badYear.json.code || badYear.json.message);
  } catch (error) {
    r.fail('reject-invalid-params', error.message);
  }

  // 无权活动 → RESOURCE_NOT_FOUND（FE 文案：活动不存在或无权查看）
  try {
    const res = await api(
      `/statistics/calendar/month?year=${now.year}&month=${now.month}&activityId=${activityId}`,
      { token: outsider.accessToken },
    );
    assert(res.status === 404, `outsider expected 404 got ${res.status} ${JSON.stringify(res.json)}`);
    assert(
      res.json.code === 'RESOURCE_NOT_FOUND' || res.json.errorCode === 'RESOURCE_NOT_FOUND',
      `code=${res.json.code}`,
    );
    r.pass('forbid-outsider-activity', res.json.code);
  } catch (error) {
    r.fail('forbid-outsider-activity', error.message);
  }

  // 日下钻：选中完成日 → 历史记录含本次提交
  try {
    const day = await api(
      `/checkins/history/days/${encodeURIComponent(targetDate)}?scope=OWN&page=1&pageSize=20&activityId=${activityId}`,
      { token: owner.accessToken },
    );
    assert(day.status === 200 && okEnvelope(day.json), `day drill ${day.status} ${JSON.stringify(day.json)}`);
    const items = day.json.data.items || day.json.data.records || [];
    assert(Array.isArray(items), 'day items not array');
    assert(
      items.some((item) => item.id === submissionId),
      `submission ${submissionId} not in day list`,
    );
    r.pass('day-drilldown', `date=${targetDate} total=${day.json.data.total ?? items.length}`);
  } catch (error) {
    r.fail('day-drilldown', error.message);
  }

  // 空日下钻：无记录不报错
  try {
    const emptyDate = `${now.year}-${String(now.month).padStart(2, '0')}-01`;
    // 若 1 号恰是提交日则用月末
    const probe =
      emptyDate === targetDate
        ? `${now.year}-${String(now.month).padStart(2, '0')}-${String(dim).padStart(2, '0')}`
        : emptyDate;
    // 仅当 probe ≠ targetDate 时断言空；否则软过
    if (probe === targetDate) {
      r.softFail('day-empty-skip', 'only one day in month equals targetDate; skip empty assert');
    } else {
      const day = await api(
        `/checkins/history/days/${encodeURIComponent(probe)}?scope=OWN&page=1&pageSize=20&activityId=${activityId}`,
        { token: owner.accessToken },
      );
      assert(day.status === 200 && okEnvelope(day.json), `empty day ${day.status}`);
      const items = day.json.data.items || [];
      const hit = items.some((item) => item.id === submissionId);
      assert(!hit, 'unexpected submission on empty probe day');
      r.pass('day-empty', `date=${probe} items=${items.length}`);
    }
  } catch (error) {
    r.fail('day-empty', error.message);
  }

  // 未登录
  try {
    const res = await api(`/statistics/calendar/month?year=${now.year}&month=${now.month}`);
    assert(res.status === 401, `anon expected 401 got ${res.status}`);
    r.pass('reject-anonymous', res.json.code || String(res.status));
  } catch (error) {
    r.fail('reject-anonymous', error.message);
  }

  // 给投影一点点缓冲（若偶发异步）；主路径已同事务
  await sleep(200);

  process.exit(r.print('M5-FE-01') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
