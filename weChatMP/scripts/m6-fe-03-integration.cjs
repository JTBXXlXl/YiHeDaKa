/**
 * M6-FE-03 互动开关 / 二级回复 / 举报 / 站内信本机 HTTP 联调。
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

async function main() {
  const r = createReporter();

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M6-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m6fe03-owner'));
    member = await login(uid('m6fe03-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M6-FE-03') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let submissionId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-g') },
      body: {
        name: `M6FE03互动${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    groupId = group.json.data.id;
    await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });

    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-act') },
      body: {
        type: 'CHECKIN',
        title: `M6FE03任务${marker}`,
        groupId,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
        openToMembers: true,
        interactionEnabled: true,
      },
    });
    assert(okEnvelope(act.json), `activity: ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    assert(act.json.data.interactionEnabled !== false, 'default interaction on');
    await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });

    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-ck') },
      body: {
        activityId,
        title: '互动联调日记',
        text: '用于开关、回复、举报与站内信。',
      },
    });
    assert(okEnvelope(created.json), `checkin: ${JSON.stringify(created.json)}`);
    submissionId = created.json.data.id;
    r.pass('fixture', submissionId);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M6-FE-03') ? 0 : 1);
  }

  let rootCommentId = '';
  try {
    const root = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-c1') },
      body: { content: '顶级评论一条' },
    });
    assert(okEnvelope(root.json), `root: ${JSON.stringify(root.json)}`);
    rootCommentId = root.json.data.id;

    const reply = await api(`/checkins/${submissionId}/comments/${rootCommentId}/replies`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-r1') },
      body: { content: '回复挂在顶级下' },
    });
    assert(okEnvelope(reply.json), `reply: ${JSON.stringify(reply.json)}`);
    assert(
      reply.json.data.parentId === rootCommentId || reply.json.data.rootId === rootCommentId,
      'parent/root linked',
    );

    const page = await api(`/checkins/${submissionId}/comments?page=1&pageSize=20`, {
      token: member.accessToken,
    });
    assert(okEnvelope(page.json), `page: ${JSON.stringify(page.json)}`);
    r.pass('two-level-reply', `root=${rootCommentId}`);
  } catch (error) {
    r.fail('two-level-reply', error.message);
  }

  try {
    const closed = await api(`/activities/${activityId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: { interactionEnabled: false },
    });
    assert(okEnvelope(closed.json), `close: ${JSON.stringify(closed.json)}`);
    assert(closed.json.data.interactionEnabled === false, 'closed');

    const blockedLike = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    assert(
      blockedLike.status >= 400 || !okEnvelope(blockedLike.json),
      `like should fail when closed: ${JSON.stringify(blockedLike.json)}`,
    );

    const blockedComment = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-blocked') },
      body: { content: '关闭后不应成功' },
    });
    assert(
      blockedComment.status >= 400 || !okEnvelope(blockedComment.json),
      `comment should fail: ${JSON.stringify(blockedComment.json)}`,
    );

    const review = await api(`/checkins/${submissionId}/reviews`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-rev') },
      body: { content: '关闭互动后点评仍可' },
    });
    assert(okEnvelope(review.json), `review still ok: ${JSON.stringify(review.json)}`);

    await api(`/activities/${activityId}/update`, {
      method: 'POST',
      token: owner.accessToken,
      body: { interactionEnabled: true },
    });
    r.pass('interaction-switch', 'closed blocks like/comment; review ok');
  } catch (error) {
    r.fail('interaction-switch', error.message);
  }

  let reportId = '';
  try {
    const self = await api('/content-reports', {
      method: 'POST',
      token: owner.accessToken,
      body: {
        targetType: 'CHECKIN_SUBMISSION',
        targetId: submissionId,
        reason: 'SPAM',
      },
    });
    assert(
      self.status >= 400 || !okEnvelope(self.json),
      `self-report should fail: ${JSON.stringify(self.json)}`,
    );

    // 成员举报圈主打卡（非自报）；另用圈主评论供屏蔽展示
    const ownerComment = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6fe03-oc') },
      body: { content: '圈主评论待举报屏蔽' },
    });
    assert(okEnvelope(ownerComment.json), `owner comment: ${JSON.stringify(ownerComment.json)}`);
    const ownerCommentId = ownerComment.json.data.id;

    const report = await api('/content-reports', {
      method: 'POST',
      token: member.accessToken,
      body: {
        targetType: 'CHECKIN_COMMENT',
        targetId: ownerCommentId,
        reason: 'ABUSE',
        description: '联调举报',
      },
    });
    assert(okEnvelope(report.json), `report: ${JSON.stringify(report.json)}`);
    reportId = report.json.data.id;

    const reviewed = await api(`/content-reports/${reportId}/review`, {
      method: 'POST',
      token: owner.accessToken,
      body: { status: 'RESOLVED', action: 'HIDE', resolution: '联调屏蔽' },
    });
    assert(okEnvelope(reviewed.json), `review: ${JSON.stringify(reviewed.json)}`);

    const detail = await api(`/checkins/${submissionId}/interactions`, {
      token: member.accessToken,
    });
    assert(okEnvelope(detail.json), `interactions: ${JSON.stringify(detail.json)}`);
    const hidden = (detail.json.data.comments || []).find((row) => row.id === ownerCommentId);
    if (hidden) {
      const text = String(hidden.content || hidden.placeholder || hidden.status || '');
      assert(
        /屏蔽|hidden|HIDDEN|HIDDEN_CONTENT/i.test(text) || hidden.hidden === true,
        `expect hidden placeholder: ${JSON.stringify(hidden)}`,
      );
    }
    r.pass('report-hide', reportId);
  } catch (error) {
    r.fail('report-hide', error.message);
  }

  try {
    await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    const inbox = await api('/inbox?page=1&pageSize=20', { token: owner.accessToken });
    assert(okEnvelope(inbox.json), `inbox: ${JSON.stringify(inbox.json)}`);
    const items = inbox.json.data.items || inbox.json.data;
    assert(Array.isArray(items), 'items array');
    const kinds = items.map((row) => row.kind);
    assert(
      kinds.includes('LIKE_SUMMARY') ||
        kinds.includes('COMMENT') ||
        kinds.includes('REPORT_RESULT') ||
        items.length >= 1,
      `expected inbox traffic: ${JSON.stringify(kinds)}`,
    );
    if (items[0]?.id) {
      const read = await api(`/inbox/${items[0].id}/read`, {
        method: 'PUT',
        token: owner.accessToken,
        body: {},
      });
      assert(okEnvelope(read.json) || read.status === 200, `read: ${JSON.stringify(read.json)}`);
    }
    r.pass('inbox-list-read', `count=${items.length}`);
  } catch (error) {
    r.fail('inbox-list-read', error.message);
  }

  process.exit(r.print('M6-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
