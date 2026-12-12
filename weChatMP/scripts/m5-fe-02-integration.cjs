/**
 * M5-FE-02 历史年视图本机接口联调。
 * 对齐前端 services/statistics.ts、pages/history 年视图与后端 docs/statistics-query-contract.md。
 * 用法：node scripts/m5-fe-02-integration.cjs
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

/** Mirror services/statistics.ts pickDefaultYear. */
function pickDefaultYear(availableYears, preferredYear) {
  const years = [...new Set(availableYears.filter((year) => Number.isInteger(year)))].sort(
    (a, b) => b - a,
  );
  if (!years.length) return null;
  if (preferredYear && years.includes(preferredYear)) return preferredYear;
  return years[0];
}

function yearHasSignal(summary, activeMonths = 0) {
  return (
    summary.requiredDays > 0 ||
    summary.completedDays > 0 ||
    summary.submissionCount > 0 ||
    activeMonths > 0
  );
}

function buildYearMonthCards(months) {
  const byMonth = new Map(months.map((item) => [item.month, item]));
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const row = byMonth.get(month) || {
      month,
      requiredDays: 0,
      completedDays: 0,
      completionRate: 0,
      submissionCount: 0,
      maxStreak: 0,
    };
    return row;
  });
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

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M5-FE-02') ? 0 : 1);
  }

  let owner;
  let outsider;
  let emptyUser;
  try {
    owner = await login(uid('m5fe02-owner'));
    outsider = await login(uid('m5fe02-out'));
    emptyUser = await login(uid('m5fe02-empty'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M5-FE-02') ? 0 : 1);
  }

  // 无活动用户：years 为空 → FE 显示「暂无年份数据」，不展示假指标
  try {
    const res = await api('/statistics/years', { token: emptyUser.accessToken });
    assert(res.status === 200 && okEnvelope(res.json), `empty years ${res.status} ${JSON.stringify(res.json)}`);
    const years = res.json.data.years;
    assert(Array.isArray(years), 'years not array');
    assert(years.length === 0, `expected empty years got ${JSON.stringify(years)}`);
    assert(pickDefaultYear(years, now.year) === null, 'pickDefaultYear should be null');
    r.pass('years-empty-user', 'no misleading year');
  } catch (error) {
    r.fail('years-empty-user', error.message);
  }

  let activityId = '';
  let targetDate = now.ymd;

  try {
    const startAt = new Date(Date.now() - 3 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe02-act') },
      body: {
        type: 'CHECKIN',
        title: 'M5FE02年视图活动',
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

    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe02-ck') },
      body: { activityId, title: '联调打卡', text: 'M5FE02年视图提交' },
    });
    assert(
      (created.status === 200 || created.status === 201) && okEnvelope(created.json),
      `checkin ${created.status} ${JSON.stringify(created.json)}`,
    );
    targetDate = created.json.data.targetDate || now.ymd;
    r.pass('seed-activity-checkin', `${activityId} date=${targetDate}`);
  } catch (error) {
    r.fail('seed-activity-checkin', error.message);
    process.exit(r.print('M5-FE-02') ? 0 : 1);
  }

  // years：含当前年（或业务日所在年），倒序；FE pickDefaultYear 优先当前年
  let availableYears = [];
  let selectedYear = now.year;
  try {
    const res = await api('/statistics/years', { token: owner.accessToken });
    assert(res.status === 200 && okEnvelope(res.json), `years ${res.status} ${JSON.stringify(res.json)}`);
    availableYears = res.json.data.years;
    assert(Array.isArray(availableYears) && availableYears.length > 0, 'years empty after activity');
    for (let i = 1; i < availableYears.length; i += 1) {
      assert(availableYears[i - 1] >= availableYears[i], 'years not descending');
    }
    const bizYear = Number(String(targetDate).slice(0, 4)) || now.year;
    assert(availableYears.includes(bizYear), `missing biz year ${bizYear} in ${JSON.stringify(availableYears)}`);
    selectedYear = pickDefaultYear(availableYears, now.year);
    assert(selectedYear != null, 'pickDefaultYear null');
    if (availableYears.includes(now.year)) {
      assert(selectedYear === now.year, `prefer current year got ${selectedYear}`);
    }
    r.pass('years-list', `years=${availableYears.join(',')} selected=${selectedYear}`);
  } catch (error) {
    r.fail('years-list', error.message);
  }

  // year 概览：固定 12 月 + summary + activeMonths
  let yearAll;
  try {
    const res = await api(`/statistics/year?year=${selectedYear}`, { token: owner.accessToken });
    assert(res.status === 200 && okEnvelope(res.json), `year all ${res.status} ${JSON.stringify(res.json)}`);
    yearAll = res.json.data;
    assert(yearAll.year === selectedYear, `year mismatch ${yearAll.year}`);
    assert(Array.isArray(yearAll.months) && yearAll.months.length === 12, `months len ${yearAll.months?.length}`);
    assert(typeof yearAll.activeMonths === 'number', 'activeMonths missing');
    assertSummaryShape(yearAll.summary, 'year.summary');

    const months = [...yearAll.months].sort((a, b) => a.month - b.month);
    for (let i = 0; i < 12; i += 1) {
      assert(months[i].month === i + 1, `month slot ${i + 1} got ${months[i].month}`);
      assertSummaryShape(months[i], `month[${i + 1}]`);
    }

    const cards = buildYearMonthCards(yearAll.months);
    assert(cards.length === 12, 'FE cards != 12');

    const hasSignal = yearHasSignal(yearAll.summary, yearAll.activeMonths);
    assert(hasSignal, 'expected year signal after checkin');
    assert(yearAll.summary.completedDays >= 1, `completedDays=${yearAll.summary.completedDays}`);
    assert(yearAll.summary.submissionCount >= 1, `submissionCount=${yearAll.summary.submissionCount}`);
    assert(yearAll.activeMonths >= 1, `activeMonths=${yearAll.activeMonths}`);

    const bizMonth = Number(String(targetDate).slice(5, 7)) || now.month;
    const monthRow = yearAll.months.find((item) => item.month === bizMonth);
    assert(monthRow, `missing month ${bizMonth}`);
    assert(monthRow.completedDays >= 1 || monthRow.submissionCount >= 1, `month ${bizMonth} no signal`);

    r.pass(
      'year-overview-all',
      `activeMonths=${yearAll.activeMonths} completed=${yearAll.summary.completedDays} rate=${yearAll.summary.completionRate}`,
    );
  } catch (error) {
    r.fail('year-overview-all', error.message);
  }

  // 按活动筛选（FE 切换活动后重拉 years + year）
  try {
    const yearsRes = await api(`/statistics/years?activityId=${activityId}`, {
      token: owner.accessToken,
    });
    assert(
      yearsRes.status === 200 && okEnvelope(yearsRes.json),
      `years act ${yearsRes.status} ${JSON.stringify(yearsRes.json)}`,
    );
    assert(yearsRes.json.data.years.includes(selectedYear), 'activity years missing selected year');

    const res = await api(`/statistics/year?year=${selectedYear}&activityId=${activityId}`, {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `year act ${res.status} ${JSON.stringify(res.json)}`);
    const data = res.json.data;
    assert(data.months.length === 12, 'activity year months');
    assertSummaryShape(data.summary, 'act.year.summary');
    assert(data.summary.completedDays >= 1, 'act completedDays');
    assert(data.activeMonths >= 1, 'act activeMonths');
    r.pass('year-activity-filter', `activityId=${activityId}`);
  } catch (error) {
    r.fail('year-activity-filter', error.message);
  }

  // 年→月下钻口径：同年同月月历可读（FE 点月份进入月视图）
  try {
    const bizMonth = Number(String(targetDate).slice(5, 7)) || now.month;
    const res = await api(`/statistics/calendar/month?year=${selectedYear}&month=${bizMonth}`, {
      token: owner.accessToken,
    });
    assert(res.status === 200 && okEnvelope(res.json), `month drill ${res.status} ${JSON.stringify(res.json)}`);
    assert(res.json.data.year === selectedYear && res.json.data.month === bizMonth, 'drill ym mismatch');
    const day = res.json.data.days.find((item) => item.date === targetDate);
    assert(day?.status === 'COMPLETED', `drill day status=${day?.status}`);
    r.pass('year-to-month-drill', `${selectedYear}-${String(bizMonth).padStart(2, '0')}`);
  } catch (error) {
    r.fail('year-to-month-drill', error.message);
  }

  // 列表有年份但查询远离业务日的空信号年：仍返回 12 零值月；FE yearQuiet
  try {
    const quietYear = selectedYear === 2099 ? 2098 : 2099;
    const res = await api(`/statistics/year?year=${quietYear}`, { token: owner.accessToken });
    assert(res.status === 200 && okEnvelope(res.json), `quiet year ${res.status} ${JSON.stringify(res.json)}`);
    const data = res.json.data;
    assert(data.months.length === 12, 'quiet months');
    assertSummaryShape(data.summary, 'quiet.summary');
    const signal = yearHasSignal(data.summary, data.activeMonths);
    // 多数实现会对无活动区间年返回全零；若有信号也不算失败，只记录
    if (!signal) {
      r.pass('year-quiet-zeros', `${quietYear} activeMonths=${data.activeMonths}`);
    } else {
      r.softFail('year-quiet-zeros', `${quietYear} unexpectedly has signal; FE still shows metrics`);
    }
  } catch (error) {
    r.fail('year-quiet-zeros', error.message);
  }

  // 非法年份 → VALIDATION_FAILED
  try {
    const bad = await api('/statistics/year?year=1800', { token: owner.accessToken });
    assert(bad.status === 400, `year=1800 expected 400 got ${bad.status}`);
    assert(
      bad.json.code === 'VALIDATION_FAILED' || bad.json.errorCode === 'VALIDATION_FAILED',
      `code=${bad.json.code}`,
    );
    r.pass('reject-invalid-year', bad.json.code || bad.json.message);

    const badYears = await api('/statistics/years?activityId=not-a-uuid', {
      token: owner.accessToken,
    });
    assert(badYears.status === 400, `bad activityId expected 400 got ${badYears.status}`);
    r.pass('reject-invalid-activityId', badYears.json.code || badYears.json.message);
  } catch (error) {
    r.fail('reject-invalid-params', error.message);
  }

  // 外人指定活动 → RESOURCE_NOT_FOUND
  try {
    const yearsOut = await api(`/statistics/years?activityId=${activityId}`, {
      token: outsider.accessToken,
    });
    assert(
      yearsOut.status === 404,
      `outsider years expected 404 got ${yearsOut.status} ${JSON.stringify(yearsOut.json)}`,
    );
    r.pass('forbid-outsider-years', yearsOut.json.code);

    const yearOut = await api(`/statistics/year?year=${selectedYear}&activityId=${activityId}`, {
      token: outsider.accessToken,
    });
    assert(
      yearOut.status === 404,
      `outsider year expected 404 got ${yearOut.status} ${JSON.stringify(yearOut.json)}`,
    );
    assert(
      yearOut.json.code === 'RESOURCE_NOT_FOUND' || yearOut.json.errorCode === 'RESOURCE_NOT_FOUND',
      `code=${yearOut.json.code}`,
    );
    r.pass('forbid-outsider-year', yearOut.json.code);
  } catch (error) {
    r.fail('forbid-outsider-activity', error.message);
  }

  // 未登录
  try {
    const res = await api(`/statistics/year?year=${selectedYear}`);
    assert(res.status === 401, `anon year expected 401 got ${res.status}`);
    r.pass('reject-anonymous-year', res.json.code || String(res.status));

    const years = await api('/statistics/years');
    assert(years.status === 401, `anon years expected 401 got ${years.status}`);
    r.pass('reject-anonymous-years', years.json.code || String(years.status));
  } catch (error) {
    r.fail('reject-anonymous', error.message);
  }

  await sleep(200);
  process.exit(r.print('M5-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
