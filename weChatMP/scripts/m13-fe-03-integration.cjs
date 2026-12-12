/**
 * M13-FE-03 赞/评/点评本机 HTTP 联调。
 * 对齐 M13-PM-01 R4/R5 / M13-BE-03：interactions、like 幂等、评论/点评 Idempotency-Key、软删计数。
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
    process.exit(r.print('M13-FE-03') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m13fe03-owner'));
    member = await login(uid('m13fe03-member'));
    outsider = await login(uid('m13fe03-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M13-FE-03') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  let submissionId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe03-g') },
      body: {
        name: `M13FE03互动${marker}`,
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
      headers: { 'Idempotency-Key': idem('m13fe03-act') },
      body: {
        type: 'CHECKIN',
        title: `M13FE03任务${marker}`,
        groupId,
        joinPolicy: 'DIRECT',
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        rules: { ...checkinRules(), allowViewOthers: true, dailySubmissionLimit: 5 },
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

    const created = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe03-ck') },
      body: {
        activityId,
        title: '今日阅读 20 分钟',
        text: '用于互动联调的日记正文。',
      },
    });
    assert(okEnvelope(created.json), `checkin: ${JSON.stringify(created.json)}`);
    submissionId = created.json.data.id;
    r.pass('seed-open-activity', submissionId);
  } catch (error) {
    r.fail('seed-open-activity', error.message);
    process.exit(r.print('M13-FE-03') ? 0 : 1);
  }

  try {
    const empty = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe03-empty') },
      body: { content: '   ' },
    });
    assert(
      empty.status === 400 || empty.json?.code === 'VALIDATION_FAILED',
      `empty comment should fail: ${JSON.stringify(empty.json)}`,
    );
    r.pass('reject-empty-comment', empty.json?.message || empty.json?.code);
  } catch (error) {
    r.fail('reject-empty-comment', error.message);
  }

  try {
    const like1 = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(like1.json), `like1: ${JSON.stringify(like1.json)}`);
    assert(like1.json.data.liked === true, 'liked true');
    assert(like1.json.data.likeCount === 1, `likeCount=${like1.json.data.likeCount}`);

    const like2 = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(like2.json), `like2: ${JSON.stringify(like2.json)}`);
    assert(like2.json.data.likeCount === 1, 'idempotent like count');

    const unlike = await api(`/checkins/${submissionId}/like`, {
      method: 'DELETE',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(unlike.json), `unlike: ${JSON.stringify(unlike.json)}`);
    assert(unlike.json.data.liked === false, 'liked false');
    assert(unlike.json.data.likeCount === 0, `unlike count=${unlike.json.data.likeCount}`);
    r.pass('like-unlike-idempotent', `count=${unlike.json.data.likeCount}`);
  } catch (error) {
    r.fail('like-unlike-idempotent', error.message);
  }

  let commentId = '';
  try {
    const key = idem('m13fe03-cmt');
    const first = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { content: '写得很扎实，继续坚持。' },
    });
    assert(okEnvelope(first.json), `comment: ${JSON.stringify(first.json)}`);
    commentId = first.json.data.id;

    const replay = await api(`/checkins/${submissionId}/comments`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { content: '写得很扎实，继续坚持。' },
    });
    assert(okEnvelope(replay.json), `replay: ${JSON.stringify(replay.json)}`);
    assert(replay.json.data.id === commentId, 'idempotent comment id');

    const detail = await api(`/checkins/${submissionId}/interactions`, {
      token: member.accessToken,
    });
    assert(okEnvelope(detail.json), `interactions: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.commentCount === 1, `commentCount=${detail.json.data.commentCount}`);
    assert((detail.json.data.comments || []).some((row) => row.id === commentId), 'comment listed');
    r.pass('comment-idempotent', commentId);
  } catch (error) {
    r.fail('comment-idempotent', error.message);
  }

  let reviewId = '';
  try {
    const denied = await api(`/checkins/${submissionId}/reviews`, {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe03-rev-m') },
      body: { content: '成员不应能点评' },
    });
    assert(notFound(denied), `member review should 404: ${JSON.stringify(denied.json)}`);

    const review = await api(`/checkins/${submissionId}/reviews`, {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m13fe03-rev') },
      body: { content: '圈主点评：节奏很好。' },
    });
    assert(okEnvelope(review.json), `review: ${JSON.stringify(review.json)}`);
    reviewId = review.json.data.id;

    const detail = await api(`/checkins/${submissionId}/interactions`, {
      token: member.accessToken,
    });
    assert(okEnvelope(detail.json), `after review: ${JSON.stringify(detail.json)}`);
    assert((detail.json.data.reviews || []).some((row) => row.id === reviewId), 'review listed');
    r.pass('review-owner-only', reviewId);
  } catch (error) {
    r.fail('review-owner-only', error.message);
  }

  try {
    const del = await api(`/checkins/${submissionId}/comments/${commentId}`, {
      method: 'DELETE',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(del.json) || del.status === 200, `delete comment: ${JSON.stringify(del.json)}`);

    const detail = await api(`/checkins/${submissionId}/interactions`, {
      token: member.accessToken,
    });
    assert(okEnvelope(detail.json), `after delete: ${JSON.stringify(detail.json)}`);
    assert(detail.json.data.commentCount === 0, `commentCount=${detail.json.data.commentCount}`);
    assert(!(detail.json.data.comments || []).some((row) => row.id === commentId), 'soft-deleted hidden');
    r.pass('delete-comment-count', `count=${detail.json.data.commentCount}`);
  } catch (error) {
    r.fail('delete-comment-count', error.message);
  }

  try {
    const withdraw = await api(`/checkins/${submissionId}/reviews/${reviewId}`, {
      method: 'DELETE',
      token: owner.accessToken,
      body: { reason: '收回点评' },
    });
    assert(
      okEnvelope(withdraw.json) || withdraw.status === 200,
      `withdraw: ${JSON.stringify(withdraw.json)}`,
    );
    const detail = await api(`/checkins/${submissionId}/interactions`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(detail.json), `after withdraw: ${JSON.stringify(detail.json)}`);
    assert(!(detail.json.data.reviews || []).some((row) => row.id === reviewId), 'review withdrawn');
    r.pass('withdraw-review', reviewId);
  } catch (error) {
    r.fail('withdraw-review', error.message);
  }

  try {
    const denied = await api(`/checkins/${submissionId}/interactions`, {
      token: outsider.accessToken,
    });
    assert(notFound(denied), `outsider expected 404: ${JSON.stringify(denied.json)}`);
    r.pass('outsider-404', denied.json?.message || denied.json?.code);
  } catch (error) {
    r.fail('outsider-404', error.message);
  }

  process.exit(r.print('M13-FE-03') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
