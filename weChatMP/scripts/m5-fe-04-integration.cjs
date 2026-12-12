/**
 * M5-FE-04 异步 Excel 导出本机接口联调。
 * 对齐前端 services/export.ts 与后端 docs/export-contract.md（M5-BE-06）。
 * 用法：node scripts/m5-fe-04-integration.cjs
 * 前置：API + Worker 已启动，Postgres/Redis 健康，local: 登录可用。
 */
const {
  api,
  assert,
  login,
  uid,
  idem,
  createReporter,
  ensureHealth,
  createGroup,
  okEnvelope,
  sleep,
} = require('./lib/m2-integration-common.cjs');

function shanghaiYmd(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

async function waitJob(token, jobId, { timeoutMs = 90000, intervalMs = 1500 } = {}) {
  const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED']);
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    const res = await api(`/export-jobs/${jobId}`, { token });
    assert(res.status === 200 && okEnvelope(res.json), `get job ${res.status} ${JSON.stringify(res.json)}`);
    last = res.json.data;
    if (terminal.has(last.status)) return last;
    await sleep(intervalMs);
  }
  throw new Error(`job ${jobId} timeout status=${last?.status} progress=${last?.progress}`);
}

async function main() {
  const r = createReporter();
  const from = shanghaiYmd(-2);
  const to = shanghaiYmd(0);

  try {
    await ensureHealth(r);
  } catch (error) {
    r.fail('health', error.message);
    process.exit(r.print('M5-FE-04') ? 0 : 1);
  }

  let owner;
  let member;
  let outsider;
  try {
    owner = await login(uid('m5fe04-owner'));
    member = await login(uid('m5fe04-member'));
    outsider = await login(uid('m5fe04-out'));
    r.pass('local-login', `owner=${owner.user.id}`);
  } catch (error) {
    r.fail('local-login', error.message);
    process.exit(r.print('M5-FE-04') ? 0 : 1);
  }

  let groupId = '';
  let activityId = '';
  try {
    const group = await createGroup(
      owner.accessToken,
      {
        name: 'M5FE04导出圈',
        visibility: 'DISCOVERABLE',
        joinPolicy: 'APPROVAL',
        showMemberList: true,
      },
      idem('m5fe04-group'),
    );
    groupId = group.id;

    const apply = await api(`/groups/${groupId}/applications`, {
      method: 'POST',
      token: member.accessToken,
    });
    assert(apply.status === 200, `apply ${apply.status}`);
    const approve = await api(`/groups/${groupId}/applications/${apply.json.data.id}/approve`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(approve.status === 200, `approve ${approve.status}`);
    r.pass('seed-group', groupId);

    const startAt = new Date(Date.now() - 3 * 86400000).toISOString();
    const act = await api('/activities', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-act') },
      body: {
        type: 'CHECKIN',
        title: 'M5FE04导出活动',
        groupId,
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
    assert(act.status === 201, `activity ${act.status} ${JSON.stringify(act.json)}`);
    activityId = act.json.data.id;
    const publish = await api(`/activities/${activityId}/publish`, {
      method: 'POST',
      token: owner.accessToken,
    });
    assert(publish.status === 200, `publish ${publish.status} ${JSON.stringify(publish.json)}`);
    r.pass('publish-activity', activityId);

    const invite = await api('/invites', {
      method: 'POST',
      token: owner.accessToken,
      body: { targetType: 'ACTIVITY', targetId: activityId, maxUses: 10 },
    });
    assert(invite.status === 201, `invite ${invite.status}`);
    const join = await api('/invites/join', {
      method: 'POST',
      token: member.accessToken,
      body: { code: invite.json.data.code },
    });
    assert(join.status === 200, `join ${join.status} ${JSON.stringify(join.json)}`);
    r.pass('member-join', join.json.data.status || 'ok');

    const ownerCheckin = await api('/checkins', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-chk-o') },
      body: { activityId, title: '联调打卡', text: '发起人导出联调打卡' },
    });
    assert(
      ownerCheckin.status === 200 || ownerCheckin.status === 201,
      `owner checkin ${ownerCheckin.status} ${JSON.stringify(ownerCheckin.json)}`,
    );
    const memberCheckin = await api('/checkins', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-chk-m') },
      body: { activityId, title: '联调打卡', text: '成员导出联调打卡' },
    });
    assert(
      memberCheckin.status === 200 || memberCheckin.status === 201,
      `member checkin ${memberCheckin.status} ${JSON.stringify(memberCheckin.json)}`,
    );
    r.pass('seed-checkins', 'ok');
  } catch (error) {
    r.fail('setup', error.message);
    process.exit(r.print('M5-FE-04') ? 0 : 1);
  }

  // 活动范围：MEMBER / DATE / RECORD；圈子仅 ACTIVITY
  try {
    const memberCreate = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-member') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME', 'COMPLETED_DAYS', 'SUBMISSION_COUNT', 'COMPLETION_RATE', 'MAX_STREAK'],
        sort: 'COMPLETED_DESC',
      },
    });
    assert(
      (memberCreate.status === 201 || memberCreate.status === 200) && okEnvelope(memberCreate.json),
      `MEMBER create ${memberCreate.status} ${JSON.stringify(memberCreate.json)}`,
    );
    assert(
      ['PENDING', 'PROCESSING', 'SUCCEEDED'].includes(memberCreate.json.data.status),
      `MEMBER status=${memberCreate.json.data.status}`,
    );
    r.pass('create-member', memberCreate.json.data.id);

    const dateCreate = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-date') },
      body: {
        activityId,
        exportType: 'DATE',
        from,
        to,
        fields: [
          'DATE',
          'REQUIRED_MEMBERS',
          'COMPLETED_MEMBERS',
          'INCOMPLETE_MEMBERS',
          'SUBMISSION_COUNT',
          'COMPLETION_RATE',
        ],
        sort: 'DATE_DESC',
      },
    });
    assert(
      (dateCreate.status === 201 || dateCreate.status === 200) && okEnvelope(dateCreate.json),
      `DATE create ${dateCreate.status} ${JSON.stringify(dateCreate.json)}`,
    );
    r.pass('create-date', dateCreate.json.data.id);

    const recordCreate = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-record') },
      body: {
        activityId,
        exportType: 'RECORD',
        from,
        to,
        fields: ['NICKNAME', 'DATE', 'COMPLETED_STATUS', 'SUBMITTED_AT', 'TEXT_SUMMARY', 'FILE_COUNT'],
      },
    });
    assert(
      (recordCreate.status === 201 || recordCreate.status === 200) && okEnvelope(recordCreate.json),
      `RECORD create ${recordCreate.status} ${JSON.stringify(recordCreate.json)}`,
    );
    r.pass('create-record', recordCreate.json.data.id);

    const activityCreate = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-activity') },
      body: {
        groupId,
        exportType: 'ACTIVITY',
        from,
        to,
        fields: [
          'ACTIVITY_TITLE',
          'PARTICIPANT_COUNT',
          'REQUIRED_DAYS',
          'COMPLETED_DAYS',
          'COMPLETION_RATE',
          'SUBMISSION_COUNT',
        ],
      },
    });
    assert(
      (activityCreate.status === 201 || activityCreate.status === 200) &&
        okEnvelope(activityCreate.json),
      `ACTIVITY create ${activityCreate.status} ${JSON.stringify(activityCreate.json)}`,
    );
    r.pass('create-group-activity', activityCreate.json.data.id);

    const badScope = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-badscope') },
      body: {
        groupId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME'],
      },
    });
    assert(
      badScope.status === 400,
      `group+MEMBER expected 400 got ${badScope.status} ${JSON.stringify(badScope.json)}`,
    );
    r.pass('reject-group-member-type', badScope.json.code || String(badScope.status));
  } catch (error) {
    r.fail('create-types', error.message);
  }

  // 敏感字段二次确认
  try {
    const noConfirm = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-phone-no') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME', 'PHONE_MASKED'],
      },
    });
    assert(
      noConfirm.status === 403,
      `sensitive without confirm expected 403 got ${noConfirm.status} ${JSON.stringify(noConfirm.json)}`,
    );
    r.pass('sensitive-require-confirm', noConfirm.json.code || 'FORBIDDEN');

    const withConfirm = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-phone-yes') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME', 'PHONE_MASKED', 'COMPLETED_DAYS'],
        sensitiveConfirmed: true,
      },
    });
    assert(
      (withConfirm.status === 201 || withConfirm.status === 200) && okEnvelope(withConfirm.json),
      `sensitive confirm ${withConfirm.status} ${JSON.stringify(withConfirm.json)}`,
    );
    r.pass('sensitive-confirmed-create', withConfirm.json.data.id);
  } catch (error) {
    r.fail('sensitive-confirm', error.message);
  }

  // 幂等：同键同内容返回原任务；同键异内容 409
  let cancelTargetId = '';
  try {
    const key = idem('m5fe04-idem');
    const body = {
      activityId,
      exportType: 'DATE',
      from,
      to,
      fields: ['DATE', 'COMPLETED_MEMBERS', 'SUBMISSION_COUNT'],
    };
    const first = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(
      (first.status === 201 || first.status === 200) && okEnvelope(first.json),
      `idem first ${first.status}`,
    );
    const replay = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body,
    });
    assert(
      (replay.status === 201 || replay.status === 200) && okEnvelope(replay.json),
      `idem replay ${replay.status}`,
    );
    assert(replay.json.data.id === first.json.data.id, 'idempotent id mismatch');
    r.pass('create-idempotent', first.json.data.id);

    const conflict = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': key },
      body: { ...body, fields: ['DATE', 'REQUIRED_MEMBERS'] },
    });
    assert(conflict.status === 409, `idem conflict expected 409 got ${conflict.status}`);
    r.pass('create-idempotent-conflict', conflict.json.code || 'CONFLICT');

    // 另建任务用于取消（尽快取消，避免刚成功）
    const forCancel = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-cancel') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME', 'SUBMISSION_COUNT'],
      },
    });
    assert(
      (forCancel.status === 201 || forCancel.status === 200) && okEnvelope(forCancel.json),
      `cancel target ${forCancel.status}`,
    );
    cancelTargetId = forCancel.json.data.id;
  } catch (error) {
    r.fail('idempotency', error.message);
  }

  // 取消排队/处理中任务；终态不可取消（Worker 很快完成时允许 409/终态竞态）
  let cancelSucceeded = false;
  try {
    assert(cancelTargetId, 'missing cancel target');
    const cancelled = await api(`/export-jobs/${cancelTargetId}/cancel`, {
      method: 'POST',
      token: owner.accessToken,
    });
    if (cancelled.status === 200 && okEnvelope(cancelled.json)) {
      assert(
        cancelled.json.data.status === 'CANCELLED' ||
          ['SUCCEEDED', 'FAILED', 'EXPIRED'].includes(cancelled.json.data.status),
        `cancel status=${cancelled.json.data.status}`,
      );
      if (cancelled.json.data.status === 'CANCELLED') {
        cancelSucceeded = true;
        r.pass('cancel-active', cancelTargetId);
        const again = await api(`/export-jobs/${cancelTargetId}/cancel`, {
          method: 'POST',
          token: owner.accessToken,
        });
        assert(
          again.status === 200 || again.status === 409,
          `repeat cancel ${again.status} ${JSON.stringify(again.json)}`,
        );
        r.pass('cancel-idempotent-or-conflict', String(again.status));
      } else {
        r.softFail(
          'cancel-active',
          `job already terminal before cancel: ${cancelled.json.data.status}`,
        );
      }
    } else if (cancelled.status === 409) {
      r.softFail(
        'cancel-active',
        `Worker finished before cancel (409): ${JSON.stringify(cancelled.json.code || cancelled.json)}`,
      );
    } else {
      throw new Error(`cancel ${cancelled.status} ${JSON.stringify(cancelled.json)}`);
    }
  } catch (error) {
    r.fail('cancel', error.message);
  }

  // 列表 + 进度轮询直到成功，再取下载 URL（不缓存）
  let succeededId = '';
  try {
    const create = await api('/export-jobs', {
      method: 'POST',
      token: owner.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-poll') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME', 'COMPLETED_DAYS', 'SUBMISSION_COUNT'],
      },
    });
    assert(
      (create.status === 201 || create.status === 200) && okEnvelope(create.json),
      `poll create ${create.status} ${JSON.stringify(create.json)}`,
    );
    const jobId = create.json.data.id;

    const list = await api('/export-jobs?page=1&pageSize=20', { token: owner.accessToken });
    assert(list.status === 200 && okEnvelope(list.json), `list ${list.status}`);
    assert(Array.isArray(list.json.data.items), 'list items');
    assert(
      list.json.data.items.some((item) => item.id === jobId),
      'created job missing from list',
    );
    r.pass('list-jobs', `total=${list.json.data.total}`);

    const done = await waitJob(owner.accessToken, jobId);
    assert(
      done.status === 'SUCCEEDED',
      `expected SUCCEEDED got ${done.status} error=${done.errorCode}`,
    );
    assert(typeof done.progress === 'number', 'progress');
    r.pass('poll-until-succeeded', `rows=${done.rowCount} progress=${done.progress}`);
    succeededId = jobId;

    const dl = await api(`/export-jobs/${jobId}/download-url`, { token: owner.accessToken });
    assert(dl.status === 200 && okEnvelope(dl.json), `download-url ${dl.status} ${JSON.stringify(dl.json)}`);
    assert(typeof dl.json.data.url === 'string' && dl.json.data.url.length > 0, 'url missing');
    assert(dl.json.data.expiresAt, 'expiresAt missing');

    // 与前端 resolveExportDownloadUrl 一致：本地相对路径需拼 API origin
    const rawUrl = dl.json.data.url;
    const absoluteUrl = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `http://127.0.0.1:3000${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
    assert(
      /^https?:\/\//i.test(rawUrl) || rawUrl.startsWith('/api/v1/export-jobs/local/'),
      `unexpected download url shape ${rawUrl}`,
    );
    r.pass('download-url-shape', rawUrl.startsWith('http') ? 'absolute' : 'relative-local');

    const file = await fetch(absoluteUrl);
    assert(file.ok, `download file HTTP ${file.status}`);
    const buf = Buffer.from(await file.arrayBuffer());
    assert(buf.length > 100, `xlsx too small ${buf.length}`);
    // XLSX 是 zip：PK
    assert(buf[0] === 0x50 && buf[1] === 0x4b, 'not zip/xlsx magic');
    r.pass('download-xlsx', `bytes=${buf.length}`);

    // 再次取 URL（前端每次现取，不缓存）
    const dl2 = await api(`/export-jobs/${jobId}/download-url`, { token: owner.accessToken });
    assert(dl2.status === 200 && okEnvelope(dl2.json), `download-url2 ${dl2.status}`);
    r.pass('download-url-fresh', 'ok');
  } catch (error) {
    r.fail('poll-download', error.message);
  }

  // 权限：成员/外人不可创建活动导出；终态不可下载过期（本机无法等 24h，仅验证 EXPIRED 门控语义 + 取消后不可下载）
  try {
    const memberForbidden = await api('/export-jobs', {
      method: 'POST',
      token: member.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-mem-forbid') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME'],
      },
    });
    assert(
      memberForbidden.status === 404 || memberForbidden.status === 403,
      `member create expected 404/403 got ${memberForbidden.status}`,
    );
    r.pass('forbid-member-create', memberForbidden.json.code || String(memberForbidden.status));

    const outForbidden = await api('/export-jobs', {
      method: 'POST',
      token: outsider.accessToken,
      headers: { 'Idempotency-Key': idem('m5fe04-out-forbid') },
      body: {
        activityId,
        exportType: 'MEMBER',
        from,
        to,
        fields: ['NICKNAME'],
      },
    });
    assert(
      outForbidden.status === 404 || outForbidden.status === 403,
      `outsider create expected 404/403 got ${outForbidden.status}`,
    );
    r.pass('forbid-outsider-create', outForbidden.json.code || String(outForbidden.status));

    if (cancelTargetId && cancelSucceeded) {
      const badDl = await api(`/export-jobs/${cancelTargetId}/download-url`, {
        token: owner.accessToken,
      });
      assert(
        badDl.status === 409 || badDl.status === 404,
        `cancelled download expected 409/404 got ${badDl.status}`,
      );
      r.pass('forbid-download-cancelled', badDl.json.code || String(badDl.status));
    } else if (cancelTargetId) {
      r.softFail(
        'forbid-download-cancelled',
        'skipped: cancel lost race to SUCCEEDED; download gate covered when cancel wins',
      );
    }

    if (succeededId) {
      const terminalCancel = await api(`/export-jobs/${succeededId}/cancel`, {
        method: 'POST',
        token: owner.accessToken,
      });
      assert(
        terminalCancel.status === 409 || terminalCancel.status === 200,
        `cancel succeeded job ${terminalCancel.status}`,
      );
      if (terminalCancel.status === 409) {
        r.pass('forbid-cancel-succeeded', terminalCancel.json.code || 'CONFLICT');
      } else {
        r.pass(
          'forbid-cancel-succeeded',
          `status=${terminalCancel.json.data?.status} (idempotent terminal)`,
        );
      }
    }

    r.softFail(
      'expire-download-gate',
      '本机无法等待 24h EXPIRED；前端 canDownloadExport(EXPIRED)=false + 后端 CONFLICT 契约已单测覆盖',
    );
  } catch (error) {
    r.fail('auth-gates', error.message);
  }

  process.exit(r.print('M5-FE-04 export integration') ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
