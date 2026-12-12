/**
 * M6-BE-05 点赞/取消 HTTP 联调：并发不重复、取消幂等、计数与 interactions 一致。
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

async function main() {
  const r = createReporter();
  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M6-BE-05') ? 0 : 1);
  }

  let owner;
  let member;
  try {
    owner = await login(uid('m6be05-owner'));
    member = await login(uid('m6be05-member'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M6-BE-05') ? 0 : 1);
  }

  let activityId = '';
  let submissionId = '';

  try {
    const marker = Date.now().toString(16).slice(-6);
    const group = await api('/groups', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6be05-g') },
      body: {
        name: `M6BE05赞${marker}`,
        visibility: 'DISCOVERABLE',
        joinPolicy: 'DIRECT',
        showMemberList: true,
      },
    });
    assert(okEnvelope(group.json), `group: ${JSON.stringify(group.json)}`);
    const groupId = group.json.data.id;
    await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
      body: {},
    });

    const created = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6be05-a') },
      body: {
        type: 'CHECKIN',
        title: 'M6BE05点赞联调',
        groupId,
        joinPolicy: 'DIRECT',
        openToMembers: true,
        interactionEnabled: true,
        timezone: 'Asia/Shanghai',
        startAt: isoIn(-1),
        endAt: isoIn(48),
        rules: {
          ...checkinRules(),
          allowViewOthers: true,
          dailyStartTime: '00:00',
          dailyEndTime: '23:59',
          dailySubmissionLimit: 5,
        },
      },
    });
    assert(okEnvelope(created.json), `create: ${JSON.stringify(created.json)}`);
    activityId = created.json.data.id;
    const published = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(published.json), `publish: ${JSON.stringify(published.json)}`);

    const submitted = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m6be05-c') },
      body: {
        activityId,
        title: '待点赞日记',
        text: 'M6-BE-05 联调正文',
      },
    });
    assert(okEnvelope(submitted.json), `checkin: ${JSON.stringify(submitted.json)}`);
    submissionId = submitted.json.data.id;
    r.pass('fixture', `activity=${activityId} submission=${submissionId}`);
  } catch (error) {
    r.fail('fixture', error.message);
    process.exit(r.print('M6-BE-05') ? 0 : 1);
  }

  try {
    const attempts = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        api(`/checkins/${submissionId}/like`, {
          method: 'PUT',
          token: member.accessToken,
          body: {},
          headers: { 'Idempotency-Key': idem(`m6be05-like-${index}`) },
        }),
      ),
    );
    for (const row of attempts) {
      assert(okEnvelope(row.json) || row.status === 200, `like: ${JSON.stringify(row.json)}`);
      assert(row.json.data.liked === true, `liked=${row.json.data.liked}`);
      assert(row.json.data.likeCount === 1, `likeCount=${row.json.data.likeCount}`);
    }
    const again = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(again.json), `like retry: ${JSON.stringify(again.json)}`);
    assert(again.json.data.likeCount === 1, 'idempotent like stays 1');
    r.pass('concurrent-like-one-row', '6 parallel → likeCount=1');
  } catch (error) {
    r.fail('concurrent-like-one-row', error.message);
  }

  try {
    const interactions = await api(`/checkins/${submissionId}/interactions`, {
      token: owner.accessToken,
    });
    assert(okEnvelope(interactions.json), `interactions: ${JSON.stringify(interactions.json)}`);
    assert(interactions.json.data.likeCount === 1, `detail likeCount=${interactions.json.data.likeCount}`);
    assert(interactions.json.data.likedByMe === false, 'owner not liked');
    r.pass('interactions-count-agrees', 'likeCount=1');
  } catch (error) {
    r.fail('interactions-count-agrees', error.message);
  }

  try {
    const unlike1 = await api(`/checkins/${submissionId}/like`, {
      method: 'DELETE',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(unlike1.json), `unlike: ${JSON.stringify(unlike1.json)}`);
    assert(unlike1.json.data.liked === false, 'liked false');
    assert(unlike1.json.data.likeCount === 0, `count=${unlike1.json.data.likeCount}`);
    const unlike2 = await api(`/checkins/${submissionId}/like`, {
      method: 'DELETE',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(unlike2.json), `unlike retry: ${JSON.stringify(unlike2.json)}`);
    assert(unlike2.json.data.likeCount === 0, 'unlike idempotent');
    r.pass('unlike-idempotent', 'likeCount=0');
  } catch (error) {
    r.fail('unlike-idempotent', error.message);
  }

  try {
    const ownerLike = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: owner.accessToken,
      body: {},
    });
    assert(okEnvelope(ownerLike.json), `owner like: ${JSON.stringify(ownerLike.json)}`);
    const memberLike = await api(`/checkins/${submissionId}/like`, {
      method: 'PUT',
      token: member.accessToken,
      body: {},
    });
    assert(okEnvelope(memberLike.json), `member like: ${JSON.stringify(memberLike.json)}`);
    assert(memberLike.json.data.likeCount === 2, `two users count=${memberLike.json.data.likeCount}`);
    const interactions = await api(`/checkins/${submissionId}/interactions`, {
      token: member.accessToken,
    });
    assert(okEnvelope(interactions.json), `interactions2: ${JSON.stringify(interactions.json)}`);
    assert(interactions.json.data.likeCount === 2, 'interactions agrees 2');
    assert(interactions.json.data.likedByMe === true, 'member likedByMe');
    r.pass('multi-user-counts', 'likeCount=2');
  } catch (error) {
    r.fail('multi-user-counts', error.message);
  }

  process.exit(r.print('M6-BE-05') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
