/**
 * M13-FE-02 任务今日/动态本机 HTTP 联调。
 * 对齐 M13-PM-01 R2/R3 / M13-BE-02：today|feed 分页、互看开关、圈成员直提入活动成员、非成员 404。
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

function notFound(res) {
  return res.status === 404 || res.json?.code === 'RESOURCE_NOT_FOUND' || res.json?.code === 404;
}

function assertFeedShape(data, label) {
  assert(Array.isArray(data.items), `${label} items`);
  assert(typeof data.total === 'number', `${label} total`);
  assert(typeof data.page === 'number', `${label} page`);
  assert(typeof data.pageSize === 'number', `${label} pageSize`);
  assert(typeof data.businessDate === 'string' && data.businessDate.length >= 8, `${label} businessDate`);
  for (const item of data.items) {
    assert(item.id && item.userId, `${label} item ids`);
    assert(typeof item.title === 'string', `${label} title`);
    assert(typeof item.summaryText === 'string', `${label} summary`);
    assert(Array.isArray(item.mediaTypes), `${label} mediaTypes`);
    assert(typeof item.relativeTime === 'string', `${label} relativeTime`);
    assert(typeof item.likeCount === 'number', `${label} likeCount`);
    assert(typeof item.commentCount === 'number', `${label} commentCount`);
  }
}

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M13-FE-02') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m13fe02-owner'));
    member = await login(uid('m13fe02-member'));
    outsider = await login(uid('m13fe02-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M13-FE-02') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let memberSubmissionId = '';
  let ownerSubmissionId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-g') },
      body: {
        name: `M13FE02动态${marker}`,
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
      headers: { 'Idempotency-Key': idem('m13fe02-act') },
      body: {
        type: 'CHECKIN',
        title: `M13FE02任务${marker}`,
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), allowViewOthers: false, dailySubmissionLimit: 5 },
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
    r.pass('seed-group-activity', activityId);
  } catch (error) {
    r.fail('seed-group-activity', error.message);
    process.exit(r.print('M13-FE-02') ? 0 : 1);
  }

  try {
    const created = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-m1') },
      body: {
        activityId,
        title: '今日阅读 20 分钟',
        text: '成员首次直提应自动成为活动成员并进入今日列表。',
      },
    });
    assert(okEnvelope(created.json), `member submit: ${JSON.stringify(created.json)}`);
    memberSubmissionId = created.json.data.id;
    r.pass('member-direct-submit', memberSubmissionId);
  } catch (error) {
    r.fail('member-direct-submit', error.message);
  }

  try {
    const today = await api(`/activities/${activityId}/checkins/today?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(today.json), `today: ${JSON.stringify(today.json)}`);
    assertFeedShape(today.json.data, 'today');
    const hit = (today.json.data.items || []).find((row) => row.id === memberSubmissionId);
    assert(hit, 'member submission missing in today');
    assert(hit.title === '今日阅读 20 分钟', `title=${hit.title}`);
    assert(typeof hit.relativeTime === 'string' && hit.relativeTime.length > 0, 'relativeTime');
    r.pass('today-list-shape', `businessDate=${today.json.data.businessDate}`);
  } catch (error) {
    r.fail('today-list-shape', error.message);
  }

  try {
    const ownerCreated = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-o1') },
      body: {
        activityId,
        title: '圈主记录',
        text: '互看关闭时普通成员不应在动态里看到本条。',
      },
    });
    assert(okEnvelope(ownerCreated.json), `owner submit: ${JSON.stringify(ownerCreated.json)}`);
    ownerSubmissionId = ownerCreated.json.data.id;

    const memberFeed = await api(`/activities/${activityId}/checkins/feed?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(memberFeed.json), `member feed: ${JSON.stringify(memberFeed.json)}`);
    assertFeedShape(memberFeed.json.data, 'member-feed');
    const ids = (memberFeed.json.data.items || []).map((row) => row.id);
    assert(ids.includes(memberSubmissionId), 'member sees self');
    assert(!ids.includes(ownerSubmissionId), 'member must not see owner when closed');

    const ownerFeed = await api(`/activities/${activityId}/checkins/feed?page=1&pageSize=20`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(ownerFeed.json), `owner feed: ${JSON.stringify(ownerFeed.json)}`);
    const ownerIds = (ownerFeed.json.data.items || []).map((row) => row.id);
    assert(ownerIds.includes(memberSubmissionId) && ownerIds.includes(ownerSubmissionId), 'owner sees both');
    r.pass('visibility-closed', `member=${ids.length} owner=${ownerIds.length}`);
  } catch (error) {
    r.fail('visibility-closed', error.message);
  }

  try {
    // 发布后规则冻结：另建开启互看的任务验证 R3
    const openAct = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-open') },
      body: {
        type: 'CHECKIN',
        title: 'M13FE02互看开启',
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
      },
    });
    assert(okEnvelope(openAct.json), `open act: ${JSON.stringify(openAct.json)}`);
    const openId = openAct.json.data.id;
    await api(`/activities/${openId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    const ownerOpen = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-oo') },
      body: { activityId: openId, title: '圈主公开日记', text: '开启互看后成员应可见。' },
    });
    assert(okEnvelope(ownerOpen.json), `owner open submit: ${JSON.stringify(ownerOpen.json)}`);
    const memberOpen = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe02-mo') },
      body: { activityId: openId, title: '成员公开日记', text: '成员自己的记录。' },
    });
    assert(okEnvelope(memberOpen.json), `member open submit: ${JSON.stringify(memberOpen.json)}`);

    const memberFeed = await api(`/activities/${openId}/checkins/feed?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(memberFeed.json), `open feed: ${JSON.stringify(memberFeed.json)}`);
    const ids = (memberFeed.json.data.items || []).map((row) => row.id);
    assert(ids.includes(ownerOpen.json.data.id), 'member should see owner when open');
    assert(ids.includes(memberOpen.json.data.id), 'member sees self when open');
    r.pass('visibility-open', `total=${memberFeed.json.data.total}`);
  } catch (error) {
    r.fail('visibility-open', error.message);
  }

  try {
    const page1 = await api(`/activities/${activityId}/checkins/feed?page=1&pageSize=1`, {
      token: owner.accessToken,
    });
    const page2 = await api(`/activities/${activityId}/checkins/feed?page=2&pageSize=1`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(page1.json) && okEnvelope(page2.json), 'pagination envelopes');
    assert(page1.json.data.items.length === 1, 'page1 size');
    assert(page2.json.data.items.length === 1, 'page2 size');
    assert(page1.json.data.items[0].id !== page2.json.data.items[0].id, 'pages distinct');
    assert(page1.json.data.total >= 2, `total=${page1.json.data.total}`);
    r.pass('feed-pagination', `${page1.json.data.items[0].id} / ${page2.json.data.items[0].id}`);
  } catch (error) {
    r.fail('feed-pagination', error.message);
  }

  try {
    const denied = await api(`/activities/${activityId}/checkins/feed`, {
      token: outsider.accessToken,
    });
    assert(notFound(denied), `outsider expected 404: ${JSON.stringify(denied.json)}`);
    r.pass('outsider-404', denied.json?.message || denied.json?.code);
  } catch (error) {
    r.fail('outsider-404', error.message);
  }

  try {
    const detail = await api(`/checkins/${memberSubmissionId}`, { token: member.accessToken });
    assert(okEnvelope(detail.json), `detail: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.version?.title === '今日阅读 20 分钟', 'detail title for player handoff');
    r.pass('detail-for-playback', detail.json.data.version?.id || memberSubmissionId);
  } catch (error) {
    r.fail('detail-for-playback', error.message);
  }

  process.exit(r.print('M13-FE-02') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
