/**
 * 为剩余手工项准备数据：分页圈、DIRECT 圈、关目录圈；并复核幂等。
 * 用法：node scripts/m2-fe-01-remaining-setup.cjs
 */
const BASE = process.env.EASYHE_API || 'http://127.0.0.1:3000/api/v1';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await response.json().catch(() => ({}));
      return { status: response.status, json };
    } catch (error) {
      lastError = error;
      await sleep(300 * (attempt + 1));
    }
  }
  throw lastError;
}

async function login(localId) {
  const nonce = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const { status, json } = await api('/auth/wechat-login', {
    method: 'POST',
    body: { code: `local:${localId}.${nonce}` },
  });
  if (status >= 300) throw new Error(`login ${localId}: ${status} ${JSON.stringify(json)}`);
  return json.data;
}

function key(label) {
  return `remain-${label}-${Date.now().toString(16)}abcdef12`;
}

async function main() {
  const owner = await login('owner');
  const member = await login('member');

  // 幂等复核
  const idem = key('idem');
  const payload = {
    name: '剩余项幂等圈',
    visibility: 'DISCOVERABLE',
    joinPolicy: 'APPROVAL',
    showMemberList: true,
  };
  const first = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem },
    body: payload,
  });
  const second = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': idem },
    body: payload,
  });
  if (first.json.data.id !== second.json.data.id) throw new Error('idempotency mismatch');

  // DIRECT 圈：申请人应直接加入
  const direct = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('direct') },
    body: {
      name: '剩余项直接加入圈',
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });

  // 关目录圈：MEMBER 不应看到成员列表
  const hiddenDir = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('hidden') },
    body: {
      name: '剩余项关闭目录圈',
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: false,
    },
  });
  await api(`/groups/${hiddenDir.json.data.id}/applications`, {
    method: 'POST',
    token: member.accessToken,
  });

  // 分页成员圈：22 名 ACTIVE 成员（含 OWNER）
  const pageMembers = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('pmembers') },
    body: {
      name: '剩余项成员分页圈',
      visibility: 'DISCOVERABLE',
      joinPolicy: 'DIRECT',
      showMemberList: true,
    },
  });
  const pageMembersId = pageMembers.json.data.id;
  for (let i = 0; i < 21; i += 1) {
    const user = await login(`pmember${i}`);
    const join = await api(`/groups/${pageMembersId}/applications`, {
      method: 'POST',
      token: user.accessToken,
    });
    if (join.status >= 300) throw new Error(`join member ${i}: ${JSON.stringify(join.json)}`);
  }
  const membersPage = await api(`/groups/${pageMembersId}/members?page=1&pageSize=20`, {
    token: owner.accessToken,
  });

  // 分页申请圈：22 条 PENDING
  const pageApps = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('papps') },
    body: {
      name: '剩余项申请分页圈',
      visibility: 'DISCOVERABLE',
      joinPolicy: 'APPROVAL',
      showMemberList: true,
    },
  });
  const pageAppsId = pageApps.json.data.id;
  for (let i = 0; i < 22; i += 1) {
    const user = await login(`papplicant${i}`);
    const apply = await api(`/groups/${pageAppsId}/applications`, {
      method: 'POST',
      token: user.accessToken,
    });
    if (apply.status >= 300) throw new Error(`apply ${i}: ${JSON.stringify(apply.json)}`);
  }
  const appsPage = await api(`/groups/${pageAppsId}/applications?page=1&pageSize=20`, {
    token: owner.accessToken,
  });

  // 边界名称
  const short = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('short') },
    body: { name: '一', visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false },
  });
  const longName = '测'.repeat(60);
  const longOk = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('long60') },
    body: { name: longName, visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false },
  });
  const tooLong = await api('/groups', {
    method: 'POST',
    token: owner.accessToken,
    headers: { 'Idempotency-Key': key('long61') },
    body: { name: `${longName}多`, visibility: 'PRIVATE', joinPolicy: 'APPROVAL', showMemberList: false },
  });

  const out = {
    idempotentGroupId: first.json.data.id,
    directGroupId: direct.json.data.id,
    hiddenDirectoryGroupId: hiddenDir.json.data.id,
    membersPagingGroupId: pageMembersId,
    membersTotal: membersPage.json.data.total,
    membersPage1Count: membersPage.json.data.items.length,
    membersHasMore: membersPage.json.data.page * membersPage.json.data.pageSize < membersPage.json.data.total,
    applicationsPagingGroupId: pageAppsId,
    applicationsTotal: appsPage.json.data.total,
    applicationsPage1Count: appsPage.json.data.items.length,
    applicationsHasMore: appsPage.json.data.page * appsPage.json.data.pageSize < appsPage.json.data.total,
    boundary: {
      oneCharStatus: short.status,
      sixtyCharStatus: longOk.status,
      sixtyOneCharStatus: tooLong.status,
    },
    openPaths: {
      direct: `pages/group-detail/index?id=${direct.json.data.id}`,
      hiddenDirectory: `pages/group-detail/index?id=${hiddenDir.json.data.id}`,
      membersPaging: `pages/group-detail/index?id=${pageMembersId}`,
      applicationsPaging: `pages/group-detail/index?id=${pageAppsId}`,
    },
  };

  console.log(JSON.stringify(out, null, 2));
  if (out.membersTotal < 22 || !out.membersHasMore) throw new Error('members paging fixture incomplete');
  if (out.applicationsTotal < 22 || !out.applicationsHasMore) throw new Error('applications paging fixture incomplete');
  if (out.boundary.oneCharStatus !== 400 || out.boundary.sixtyCharStatus !== 201 || out.boundary.sixtyOneCharStatus !== 400) {
    throw new Error(`boundary unexpected: ${JSON.stringify(out.boundary)}`);
  }
  console.log('\nSETUP_OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
