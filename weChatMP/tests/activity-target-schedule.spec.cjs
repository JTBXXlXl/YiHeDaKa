/**
 * 目标打卡天数 vs 活动日程 规则用例
 *
 * 设计规则（由本文件锁定）：
 * R1 可打卡业务日：存在 endAt 时，按 rules.frequencyType 在起止「本地日」闭区间内计数；
 *    无 endAt / 无法解析 / 开始日晚于结束日 → 返回 null（不限制目标）。
 * R2 DAILY：闭区间内每个自然日计 1 天。
 * R3 WEEKLY：仅计 weekdays（1=周一…7=周日）命中日。
 * R4 MONTHLY：仅计 monthDays（1–31）命中日。
 * R5 CUSTOM：仅计落在闭区间内的 customDates。
 * R6 目标天数 null/undefined：不校验，通过。
 * R7 目标有值且 available 为数字：必须 target ≤ available，否则「打卡时间超出结束时间」。
 * R8 目标 = available：边界成功；目标 = available + 1：失败。
 * R9 创建页约定（frequency=DAILY 且目标=起止日期闭区间天数）：与 available 恒等，必通过。
 * R10 每日时段只影响 startAt/endAt 的时刻，不改变本地日计数（同日 09:00–18:00 仍计 1 天）。
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultRules,
  countScheduledCheckinDays,
  validateTargetFitsSchedule,
  validateActivity,
  validateTargetCheckinDays,
} = require('../.test-build/services/activities.js');

const ERR_OVER = /打卡时间超出结束时间/;

function dailyRules(extra = {}) {
  return { ...defaultRules('CHECKIN'), frequencyType: 'DAILY', ...extra };
}

function iso(date, time = '09:00') {
  return `${date}T${time}:00+08:00`;
}

/** 与创建页一致：起止本地日闭区间天数 */
function inclusiveDays(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

describe('countScheduledCheckinDays — success paths', () => {
  it('R2/R10: 单日活动 + DAILY + 同日时段 → 1', () => {
    const n = countScheduledCheckinDays(
      iso('2026-12-16', '09:00'),
      iso('2026-12-16', '18:00'),
      dailyRules(),
    );
    assert.equal(n, 1);
  });

  it('R2: 跨多日 DAILY 计闭区间天数', () => {
    assert.equal(
      countScheduledCheckinDays(iso('2026-12-01'), iso('2026-12-07', '18:00'), dailyRules()),
      7,
    );
  });

  it('R3: WEEKLY 只计命中星期', () => {
    // 2026-12-14 周一 … 12-20 周日；weekdays=[1,3] → 周一、周三
    const n = countScheduledCheckinDays(
      iso('2026-12-14'),
      iso('2026-12-20', '18:00'),
      { ...dailyRules(), frequencyType: 'WEEKLY', weekdays: [1, 3] },
    );
    assert.equal(n, 2);
  });

  it('R4: MONTHLY 只计命中日号', () => {
    const n = countScheduledCheckinDays(
      iso('2026-12-01'),
      iso('2026-12-31', '18:00'),
      { ...dailyRules(), frequencyType: 'MONTHLY', monthDays: [1, 15, 31] },
    );
    assert.equal(n, 3);
  });

  it('R5: CUSTOM 只计区间内日期', () => {
    const n = countScheduledCheckinDays(
      iso('2026-12-01'),
      iso('2026-12-10', '18:00'),
      {
        ...dailyRules(),
        frequencyType: 'CUSTOM',
        customDates: ['2026-11-30', '2026-12-02', '2026-12-05', '2026-12-11'],
      },
    );
    assert.equal(n, 2);
  });

  it('R1: 无 endAt → null（不限制）', () => {
    assert.equal(countScheduledCheckinDays(iso('2026-12-16'), null, dailyRules()), null);
    assert.equal(countScheduledCheckinDays(iso('2026-12-16'), undefined, dailyRules()), null);
  });
});

describe('countScheduledCheckinDays — error / empty paths', () => {
  it('R1: 开始日晚于结束日 → null', () => {
    assert.equal(
      countScheduledCheckinDays(iso('2026-12-17'), iso('2026-12-16', '18:00'), dailyRules()),
      null,
    );
  });

  it('R3: WEEKLY 无命中日 → 0', () => {
    // 2026-12-16 周三；只选周一
    assert.equal(
      countScheduledCheckinDays(
        iso('2026-12-16'),
        iso('2026-12-16', '18:00'),
        { ...dailyRules(), frequencyType: 'WEEKLY', weekdays: [1] },
      ),
      0,
    );
  });

  it('R5: CUSTOM 无区间内日期 → 0', () => {
    assert.equal(
      countScheduledCheckinDays(
        iso('2026-12-16'),
        iso('2026-12-16', '18:00'),
        { ...dailyRules(), frequencyType: 'CUSTOM', customDates: ['2026-12-01'] },
      ),
      0,
    );
  });
});

describe('validateTargetFitsSchedule — success paths', () => {
  it('R6: 未设目标 → 通过', () => {
    assert.equal(
      validateTargetFitsSchedule({
        targetCheckinDays: null,
        startAt: iso('2026-12-16'),
        endAt: iso('2026-12-16', '18:00'),
        rules: dailyRules(),
      }),
      '',
    );
  });

  it('R8/R9/R10: 单日 DAILY 目标=1（创建页截图场景）→ 通过', () => {
    const startAt = iso('2026-12-16', '09:00');
    const endAt = iso('2026-12-16', '18:00');
    const rules = dailyRules();
    const available = countScheduledCheckinDays(startAt, endAt, rules);
    assert.equal(available, 1);
    assert.equal(
      validateTargetFitsSchedule({ targetCheckinDays: 1, startAt, endAt, rules }),
      '',
    );
  });

  it('R8: 目标 = available → 通过', () => {
    const startAt = iso('2026-12-01');
    const endAt = iso('2026-12-07', '18:00');
    const rules = dailyRules();
    const available = countScheduledCheckinDays(startAt, endAt, rules);
    assert.equal(
      validateTargetFitsSchedule({ targetCheckinDays: available, startAt, endAt, rules }),
      '',
    );
  });

  it('R9: 创建页约定 target=闭区间天数 + DAILY → 通过', () => {
    const startDate = '2026-12-16';
    const endDate = '2026-12-20';
    const target = inclusiveDays(startDate, endDate);
    const startAt = iso(startDate, '09:00');
    const endAt = iso(endDate, '18:00');
    const rules = dailyRules();
    assert.equal(target, 5);
    assert.equal(countScheduledCheckinDays(startAt, endAt, rules), target);
    assert.equal(
      validateTargetFitsSchedule({ targetCheckinDays: target, startAt, endAt, rules }),
      '',
    );
  });

  it('R1: 无 endAt 时即使目标很大也不报超出', () => {
    assert.equal(
      validateTargetFitsSchedule({
        targetCheckinDays: 30,
        startAt: iso('2026-12-16'),
        endAt: null,
        rules: dailyRules(),
      }),
      '',
    );
  });

  it('WEEKLY: 目标不超过命中日 → 通过', () => {
    const startAt = iso('2026-12-14');
    const endAt = iso('2026-12-20', '18:00');
    const rules = { ...dailyRules(), frequencyType: 'WEEKLY', weekdays: [1, 3] };
    assert.equal(
      validateTargetFitsSchedule({ targetCheckinDays: 2, startAt, endAt, rules }),
      '',
    );
  });
});

describe('validateTargetFitsSchedule — error paths', () => {
  it('R7/R8: 目标 = available + 1 → 打卡时间超出结束时间', () => {
    const startAt = iso('2026-12-16', '09:00');
    const endAt = iso('2026-12-16', '18:00');
    const rules = dailyRules();
    assert.match(
      validateTargetFitsSchedule({ targetCheckinDays: 2, startAt, endAt, rules }),
      ERR_OVER,
    );
  });

  it('R7: 多日 DAILY 目标大于跨度 → 失败', () => {
    assert.match(
      validateTargetFitsSchedule({
        targetCheckinDays: 8,
        startAt: iso('2026-12-01'),
        endAt: iso('2026-12-07', '18:00'),
        rules: dailyRules(),
      }),
      ERR_OVER,
    );
  });

  it('WEEKLY: 目标大于命中日 → 失败', () => {
    assert.match(
      validateTargetFitsSchedule({
        targetCheckinDays: 3,
        startAt: iso('2026-12-14'),
        endAt: iso('2026-12-20', '18:00'),
        rules: { ...dailyRules(), frequencyType: 'WEEKLY', weekdays: [1, 3] },
      }),
      ERR_OVER,
    );
  });

  it('CUSTOM: available=0 且目标=1 → 失败', () => {
    assert.match(
      validateTargetFitsSchedule({
        targetCheckinDays: 1,
        startAt: iso('2026-12-16'),
        endAt: iso('2026-12-16', '18:00'),
        rules: { ...dailyRules(), frequencyType: 'CUSTOM', customDates: ['2026-01-01'] },
      }),
      ERR_OVER,
    );
  });
});

describe('validateTargetFitsSchedule — boundary values', () => {
  it('目标下限 1 且 available=1 → 通过', () => {
    assert.equal(
      validateTargetFitsSchedule({
        targetCheckinDays: 1,
        startAt: iso('2026-12-16'),
        endAt: iso('2026-12-16', '18:00'),
        rules: dailyRules(),
      }),
      '',
    );
  });

  it('目标上限 366：跨度足够 → 通过；跨度不足 → 失败', () => {
    const startAt = iso('2026-01-01');
    const endEnough = iso('2026-12-31', '23:59'); // 365 天？2026非闰年 365 天
    const days = countScheduledCheckinDays(startAt, endEnough, dailyRules());
    assert.equal(days, 365);
    assert.match(
      validateTargetFitsSchedule({
        targetCheckinDays: 366,
        startAt,
        endAt: endEnough,
        rules: dailyRules(),
      }),
      ERR_OVER,
    );
    // 366 天跨度：2026-01-01 ~ 2026-12-31 = 365；需到 2027-01-01
    const end366 = iso('2027-01-01', '18:00');
    assert.equal(countScheduledCheckinDays(startAt, end366, dailyRules()), 366);
    assert.equal(
      validateTargetFitsSchedule({
        targetCheckinDays: 366,
        startAt,
        endAt: end366,
        rules: dailyRules(),
      }),
      '',
    );
  });

  it('validateTargetCheckinDays 边界：0/367 非法，1/366 合法', () => {
    assert.match(validateTargetCheckinDays(0), /1–366/);
    assert.match(validateTargetCheckinDays(367), /1–366/);
    assert.equal(validateTargetCheckinDays(1), '');
    assert.equal(validateTargetCheckinDays(366), '');
  });

  it('跨年闭区间：2026-12-31 ~ 2027-01-01 → 2 天', () => {
    assert.equal(
      countScheduledCheckinDays(iso('2026-12-31'), iso('2027-01-01', '18:00'), dailyRules()),
      2,
    );
  });
});

describe('validateActivity 集成 — days-only 创建契约', () => {
  it('成功：不传 startAt/endAt/每日时段，仅传天数与内容规则', () => {
    const rules = {
      dailySubmissionLimit: 1,
      allowViewOthers: true,
      contentRule: {
        text: { enabled: true, required: false, maxLength: 5000 },
        image: { enabled: true, required: false, maxCount: 9 },
        file: { enabled: true, required: false, maxCount: 5 },
        audio: { enabled: true, required: false, maxCount: 1, minDurationMs: 3000, maxDurationMs: 600000 },
        minimumContentTypes: 1,
      },
    };
    const err = validateActivity({
      type: 'CHECKIN',
      title: '神舟飞船',
      description: '上到下次',
      timezone: 'Asia/Shanghai',
      targetCheckinDays: 1,
      rules,
    });
    assert.equal(err, '');
  });

  it('兼容：仍传 startAt 且目标超出日程 → 打卡时间超出结束时间', () => {
    const rules = dailyRules({
      dailyStartTime: '09:00',
      dailyEndTime: '18:00',
      contentRule: {
        text: { enabled: true, required: false, maxLength: 5000 },
        image: { enabled: false, required: false, maxCount: 9 },
        file: { enabled: false, required: false, maxCount: 5 },
        minimumContentTypes: 1,
      },
    });
    assert.match(
      validateActivity({
        type: 'CHECKIN',
        title: '神舟飞船',
        timezone: 'Asia/Shanghai',
        startAt: iso('2026-12-16', '09:00'),
        endAt: iso('2026-12-16', '18:00'),
        targetCheckinDays: 2,
        rules,
      }),
      ERR_OVER,
    );
  });
});
