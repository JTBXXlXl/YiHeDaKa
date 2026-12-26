/** Run after npm run test:compile. Uses the compiled frontend services over real HTTP.
 * EASYHE_API must explicitly select a local test API; no production requests.
 * Content-safety sandbox results do not validate WeChat live review or delivery.
 */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const base = process.env.EASYHE_API;
if (!base || !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/api\/v1$/.test(base)) {
  throw new Error('Set EASYHE_API to an explicit localhost test API');
}
const storage = new Map();
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  showToast() {}, reLaunch() {},
  login: (options) => options.success({ code: `local:fe-contract-${randomUUID()}.${Date.now()}` }),
  request: (options) => {
    const url = new URL(base + options.url.split('/api/v1')[1]);
    const method = options.method || 'GET';
    if (method === 'GET') {
      for (const [key, value] of Object.entries(options.data || {})) url.searchParams.set(key, String(value));
    }
    fetch(url, { method, headers: options.header, signal: AbortSignal.timeout(options.timeout),
      ...(method !== 'GET' && options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
    }).then(async (response) => options.success({ statusCode: response.status,
      header: Object.fromEntries(response.headers), data: await response.json(),
    })).catch((error) => options.fail({ errMsg: error.message }));
  },
};
const load = (name) => require(`../.test-build/services/${name}.js`);
const { activityService, defaultRules, toWritableRules } = load('activities');
const { groupService } = load('groups');
const { planService } = load('plans');
const { templateService } = load('templates');
const { checkinService } = load('checkins');
const { completionService } = load('completion');
const { checkinHistoryService } = load('checkin-history');
const results = [];
async function test(name, action) {
  try { await action(); results.push({ name, status: 'PASS' }); }
  catch (error) { results.push({ name, status: 'FAIL', code: error.code, message: error.message }); }
}
const key = () => `fe-contract-${randomUUID()}`;
async function main() {
  await load('auth').login();
  await test('login / restore session', async () => assert.ok((await load('auth').restoreSession()).id));
  let group, plan, activity, submission, template;
  await test('create group', async () => {
    group = await groupService.create({ name: '前端契约联调', visibility: 'DISCOVERABLE', joinPolicy: 'DIRECT', showMemberList: true }, key());
    assert.ok(group.id);
  });
  if (group) {
    await test('my groups pagination', async () => assert.ok((await groupService.mine(1)).items.some(x => x.id === group.id)));
    await test('group detail', async () => assert.equal((await groupService.get(group.id)).myRole, 'OWNER'));
    await test('create / publish plan', async () => {
      plan = await planService.create(group.id, { name: '前端联调计划', startDate: new Date().toISOString().slice(0, 10) }, key());
      assert.equal((await planService.transition(plan.id, 'publish')).status, 'PUBLISHED');
    });
    await test('group invite / leave / rejoin with same code', async () => {
      const { authStore } = require('../.test-build/stores/auth.js');
      const owner = { ...authStore.getState() };
      try {
        const service = load('invites').inviteService;
        const invite = await service.create({ targetType: 'GROUP', targetId: group.id });
        assert.ok(invite.code);
        await load('auth').login();
        assert.equal((await service.resolve({ code: invite.code })).status, 'ACTIVE');
        assert.equal((await service.join({ code: invite.code })).status, 'ACTIVE');
        await groupService.leave(group.id);
        assert.equal((await service.join({ code: invite.code })).status, 'ACTIVE');
      } finally {
        authStore.setSession(owner.accessToken, owner.refreshToken, owner.user, owner.accessExpiresAt, owner.refreshExpiresAt);
      }
    });
  }
  await test('create task with days-only rules', async () => {
    activity = await activityService.create({ type: 'CHECKIN', title: '前端契约打卡', targetCheckinDays: 7,
      ...(plan ? { groupId: group.id, planId: plan.id } : {}), rules: toWritableRules(defaultRules('CHECKIN')) }, key());
    assert.equal(activity.rules.frequencyType, 'DAILY');
    assert.equal(activity.targetCheckinDays, 7);
    assert.ok(activity.endAt);
    if (plan) assert.equal(activity.requiredInPlan, false);
  });
  if (activity) {
    await test('update draft', async () => assert.equal((await activityService.update(activity.id, { title: '更新联调任务', targetCheckinDays: 8 })).targetCheckinDays, 8));
    await test('publish task', async () => assert.equal((await activityService.transition(activity.id, 'publish')).status, 'PUBLISHED'));
    await test('task list and capabilities', async () => {
      assert.ok((await activityService.list(1, 'PUBLISHED')).items.some(x => x.id === activity.id));
      assert.equal((await activityService.get(activity.id)).capabilities.canSubmit, true);
    });
    if (plan) {
      await test('plan tasks paginated response', async () => {
        const page = await planService.listTasks(plan.id, 1);
        assert.ok(page.items.some(x => x.id === activity.id && x.requiredInPlan === false));
      });
      await test('optional plan completion', async () => assert.equal((await completionService.plan(plan.id)).state, 'NOT_REQUIRED'));
      await test('group completion without required rules', async () => {
        const status = await completionService.group(group.id);
        assert.equal(status.state, 'NOT_CONFIGURED');
        assert.equal(status.requiredTaskCount, 0);
      });
    }
    await test('submit checkin / idempotent retry', async () => {
      const input = { activityId: activity.id, title: '联调日记', text: '前端服务真实HTTP联调' };
      const idem = key();
      submission = await checkinService.create(input, idem);
      assert.ok(submission.id);
      assert.equal((await checkinService.create(input, idem)).id, submission.id);
    });
    if (submission) {
      await test('checkin detail and history', async () => {
        assert.equal((await checkinHistoryService.detail(submission.id)).id, submission.id);
        assert.ok(Array.isArray((await checkinHistoryService.days()).items));
      });
      await test('delete / restore checkin', async () => {
        await checkinService.remove(submission.id, undefined, key());
        await checkinService.restore(submission.id, undefined, key());
        assert.equal((await completionService.activity(activity.id)).state, 'COMPLETED');
      });
    }
    await test('reminder settings', async () => {
      await load('reminders').reminderService.updateActivitySettings(activity.id, { systemPushEnabled: true, incompleteReminderEnabled: true });
    });
    for (const [category, originalName, mimeType] of [
      ['IMAGE', '联调图片.png', 'image/png'], ['DOCUMENT', '联调文件.txt', 'text/plain'],
      ['AUDIO', '联调录音.mp3', 'audio/mpeg'], ['VIDEO', '联调视频.mp4', 'video/mp4'],
    ]) {
      await test(`upload ${category} session / cancel`, async () => {
        const service = load('uploads').uploadService;
        const session = await service.createSession({ activityId: activity.id, batchId: randomUUID(), category, originalName, mimeType, sizeBytes: 100 }, key());
        assert.ok(session.id); await service.cancel(session.id);
      });
    }
    await test('monthly calendar / yearly statistics', async () => {
      const service = load('statistics').statisticsService;
      const now = new Date();
      await service.monthCalendar(now.getUTCFullYear(), now.getUTCMonth() + 1, activity.id);
      await service.year(now.getUTCFullYear(), activity.id);
    });
    await test('end task / cannot submit', async () => {
      await activityService.transition(activity.id, 'end');
      assert.equal((await activityService.get(activity.id)).capabilities.canSubmit, false);
    });
  }
  await test('create template with current rules', async () => {
    const { items } = await templateService.categories();
    assert.ok(items.length, 'test database needs template categories');
    template = await templateService.create({ scope: 'PERSONAL', categoryId: items[0].id, activityType: 'CHECKIN', name: '联调模板', titleTemplate: '模板联调任务', rules: defaultRules('CHECKIN') }, key());
    assert.ok(template.id);
  });
  if (template) {
    await test('update template rules', async () => { await templateService.update(template.id, { rules: defaultRules('CHECKIN') }); });
    await test('template creates days-only draft', async () => {
      const draft = await templateService.createActivity(template.id, { targetCheckinDays: 7 }, key());
      assert.equal(draft.status, 'DRAFT'); assert.equal(draft.targetCheckinDays, 7);
    });
  }
  await test('help category / article queries', async () => {
    await load('help').helpService.categories(); await load('help').helpService.articles();
  });
  await test('inbox pagination / read all', async () => {
    assert.ok(Array.isArray((await load('inbox').inboxService.list()).items));
    await load('inbox').inboxService.markAllRead();
  });
  await test('logout', async () => { await load('auth').logout(); });
  console.log(JSON.stringify({ base, note: 'HTTP via frontend wx.request adapter; no WeChat runtime verification', results }, null, 2));
  process.exitCode = results.some(x => x.status === 'FAIL') ? 1 : 0;
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
