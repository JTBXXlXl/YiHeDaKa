import { isFullJestDatabase } from './helpers/isolated-test-target';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/http/api-response.interceptor';
import { createValidationPipe } from '../src/common/http/validation.pipe';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { OutboxService } from '../src/infrastructure/outbox/outbox.service';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { ActivityService } from '../src/modules/activity/activity.service';
import { ActivityRulePolicy } from '../src/modules/activity/activity-rule.policy';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinController } from '../src/modules/checkin/checkin.controller';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { CheckinHistoryController } from '../src/modules/checkin/checkin-history.controller';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { FileService } from '../src/modules/file/file.service';
import { StorageGateway } from '../src/modules/file/storage.gateway';
import { UploadPolicy } from '../src/modules/file/upload.policy';
import { GroupService } from '../src/modules/group/group.service';
import { GroupActivityAccessService } from '../src/modules/group/group-activity-access.service';
import type { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { PlanService } from '../src/modules/plan/plan.service';
import { PlanController } from '../src/modules/plan/plan.controller';
import { CompletionService } from '../src/modules/statistics/completion.service';
import { CompletionFactService } from '../src/modules/statistics/completion-fact.service';
import { GroupCompletionController } from '../src/modules/statistics/completion.controller';
import { allowContentSafety } from './content-safety.stub';

jest.setTimeout(30_000);

// Fixtures deliberately remain in this throwaway DB until the runner removes its
// labelled container/volume. Never run this suite against application data.
describe('retained personal and plan CHECKIN flows against isolated PostgreSQL', () => {
  const db = new PrismaClient();
  const client = db as unknown as PrismaService;
  const audit = new AuditService(client);
  const outbox = new OutboxService(client);
  const avatars = {
    present: (value: string | null) => Promise.resolve(value),
    presentMany: (values: Array<string | null>) => Promise.resolve(values),
  } as AvatarUrlPresenter;
  const groups = new GroupService(client, audit, outbox, avatars, allowContentSafety);
  const activities = new ActivityService(
    client,
    new GroupActivityAccessService(client, groups),
    new ActivityRulePolicy(),
    audit,
    outbox,
    allowContentSafety,
  );
  const plans = new PlanService(client, audit, outbox, allowContentSafety);
  const files = new FileService(client, {} as StorageGateway, {} as UploadPolicy, audit);
  const checkins = new CheckinService(client, files, audit, outbox, allowContentSafety);
  const lifecycle = new CheckinLifecycleService(client, files, audit, outbox, allowContentSafety);
  const history = new CheckinHistoryService(client);
  const completion = new CompletionService(client, audit, new CompletionFactService());
  const owner = randomUUID(),
    member = randomUUID(),
    outsider = randomUUID();
  let app: INestApplication;
  let baseUrl: string, groupId: string, planId: string, personalId: string, taskId: string;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      !isFullJestDatabase(url) &&
      (process.env.EASYHE_RETAINED_ISOLATED !== '1' ||
        url.hostname !== '127.0.0.1' ||
        url.pathname !== '/p1_01')
    )
      throw new Error('Use retained-checkin-isolated-regression.cjs');
    await db.$connect();
    await db.user.createMany({
      data: [owner, member, outsider].map((id) => ({ id, openid: `retained-${id}` })),
    });
    groupId = (
      await groups.create(
        owner,
        { name: '保留计划圈', joinPolicy: 'DIRECT', visibility: 'DISCOVERABLE' },
        'retained-group',
        randomUUID(),
      )
    ).id;
    await groups.apply(member, groupId, 'retained-member');
    planId = (
      await plans.create(
        owner,
        groupId,
        { name: '保留计划', startDate: '2026-01-01', endDate: '2099-12-31' },
        'retained-plan',
        randomUUID(),
      )
    ).id;
    await plans.transition(owner, planId, 'PUBLISHED', 'retained-plan-publish');
    for (const inPlan of [false, true]) {
      const activity = await activities.create(
        owner,
        {
          type: 'CHECKIN',
          title: inPlan ? '计划内任务' : '个人打卡',
          targetCheckinDays: 7,
          ...(inPlan ? { groupId, planId } : {}),
          rules: {
            dailySubmissionLimit: 3,
            contentRule: {
              text: { enabled: true, required: true, maxLength: 5000 },
              minimumContentTypes: 1,
            },
          },
        },
        'retained-create',
        randomUUID(),
      );
      await activities.publish(owner, activity.id, 'retained-publish');
      if (inPlan) taskId = activity.id;
      else personalId = activity.id;
    }
    const legacyBook = await db.book.create({
      data: { title: '历史绑书', createdByUserId: owner },
    });
    await db.activityBookBinding.create({
      data: {
        activityId: taskId,
        bookId: legacyBook.id,
        boundByUserId: owner,
      },
    });
    const module = await Test.createTestingModule({
      controllers: [
        CheckinController,
        CheckinHistoryController,
        PlanController,
        GroupCompletionController,
      ],
      providers: [
        { provide: CheckinService, useValue: checkins },
        { provide: CheckinLifecycleService, useValue: lifecycle },
        { provide: CheckinHistoryService, useValue: history },
        { provide: PlanService, useValue: plans },
        { provide: CompletionService, useValue: completion },
        { provide: ContentSafetyDraftService, useValue: {} },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
      ],
    })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<RequestWithId>();
          const id = req.header('x-test-user');
          if (!id || !([owner, member, outsider] as string[]).includes(id)) return false;
          req.authUser = { id, status: 'ACTIVE' };
          req.requestId = randomUUID();
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
    await db.$disconnect();
  });

  function request(
    actor: string,
    path: string,
    body?: unknown,
    key = randomUUID(),
    method = 'POST',
  ) {
    return fetch(`${baseUrl}/api/v1/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-test-user': actor, 'Idempotency-Key': key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  it.each([false, true])(
    'creates, replays, edits, reads, deletes and restores a retained task (inPlan=%s)',
    async (inPlan) => {
      const activityId = inPlan ? taskId : personalId;
      const actor = inPlan ? member : owner;
      const key = randomUUID(),
        body = { activityId, title: '保留打卡标题', text: '保留正文' };
      const response = await request(actor, 'checkins', body, key);
      expect(response.status).toBe(200);
      const first = (await response.json()) as { data: { id: string; versionId: string } };
      const replay = await request(actor, 'checkins', body, key);
      expect(replay.status).toBe(200);
      expect(((await replay.json()) as { data: { id: string } }).data.id).toBe(first.data.id);
      expect((await request(actor, 'checkins', { ...body, text: '异参' }, key)).status).toBe(409);
      expect(await db.checkinSubmission.count({ where: { activityId, userId: actor } })).toBe(1);
      expect(
        await db.checkinSubmissionVersion.count({ where: { submissionId: first.data.id } }),
      ).toBe(1);
      expect(
        await db.auditLog.count({
          where: { targetId: first.data.id, action: 'CHECKIN_SUBMITTED' },
        }),
      ).toBe(1);
      expect(
        await db.outboxEvent.count({
          where: { aggregateId: first.data.id, eventType: 'Checkin.Submitted' },
        }),
      ).toBe(1);
      expect((await activities.get(actor, activityId)).capabilities).toMatchObject({
        canApplyMakeup: false,
        canManageMakeup: false,
      });
      expect(
        (await request(actor, `checkins/${first.data.id}/versions`, { text: '编辑后正文' })).status,
      ).toBe(200);
      const detail = await request(
        actor,
        `checkins/${first.data.id}`,
        undefined,
        randomUUID(),
        'GET',
      );
      expect(detail.status).toBe(200);
      expect(
        await db.checkinSubmissionVersion.count({ where: { submissionId: first.data.id } }),
      ).toBe(2);
      expect(
        (await request(outsider, `checkins/${first.data.id}`, undefined, randomUUID(), 'GET'))
          .status,
      ).toBe(404);
      expect(
        (await request(actor, `checkins/${first.data.id}`, {}, randomUUID(), 'DELETE')).status,
      ).toBe(200);
      expect(
        (
          await db.userActivityDailyStat.findFirstOrThrow({
            where: { activityId, userId: actor },
          })
        ).validSubmissionCount,
      ).toBe(0);
      expect((await request(actor, `checkins/${first.data.id}/restore`, {})).status).toBe(200);
      expect(
        (
          await db.userActivityDailyStat.findFirstOrThrow({
            where: { activityId, userId: actor },
          })
        ).validSubmissionCount,
      ).toBe(1);
      if (inPlan)
        expect(
          await db.activityMember.findUnique({
            where: { activityId_userId: { activityId, userId: member } },
          }),
        ).toMatchObject({ status: 'ACTIVE' });
    },
  );

  it('enforces actual daily quota under concurrent requests for the retained plan task', async () => {
    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        request(member, 'checkins', {
          activityId: taskId,
          title: `并发${i}`,
          text: '并发额度',
        }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 409, 409]);
    expect(
      await db.checkinSubmission.count({
        where: { activityId: taskId, userId: member, status: 'VALID' },
      }),
    ).toBe(3);
    expect(
      (
        await db.userActivityDailyStat.findFirstOrThrow({
          where: { activityId: taskId, userId: member },
        })
      ).validSubmissionCount,
    ).toBe(3);
  });

  it('rejects book/makeup and legacy rule/unbind requests without extra business rows', async () => {
    const before = await db.checkinSubmission.count({ where: { activityId: taskId } });
    expect(
      (
        await request(member, 'checkins', {
          activityId: taskId,
          title: '选书',
          text: '正文',
          bookId: randomUUID(),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(
          owner,
          `groups/${groupId}/completion-rule`,
          { enabled: true },
          randomUUID(),
          'PUT',
        )
      ).status,
    ).toBe(404);
    expect((await request(owner, `plans/${planId}/tasks/${taskId}/unbind`, {})).status).toBe(404);
    await expect(
      checkins.create(
        { activityId: taskId, title: '补卡', text: '正文' },
        member,
        randomUUID(),
        'retained-makeup',
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(await db.checkinSubmission.count({ where: { activityId: taskId } })).toBe(before);
    expect((await db.activity.findUniqueOrThrow({ where: { id: taskId } })).planId).toBe(planId);
    expect(await db.groupCompletionRule.count({ where: { groupId } })).toBe(0);
  });

  it('hides historical independent tasks while retaining plan list visibility and access control', async () => {
    const legacy = await db.activity.create({
      data: {
        ownerId: owner,
        groupId,
        type: 'CHECKIN',
        title: '历史独立任务',
        status: 'PUBLISHED',
        startAt: new Date(),
        rule: { create: { frequencyType: 'DAILY', contentRule: {} } },
        members: { create: { userId: owner, role: 'OWNER' } },
      },
    });
    const before = await db.activity.count({ where: { groupId } });
    await expect(
      activities.create(
        owner,
        {
          type: 'CHECKIN',
          groupId,
          title: '禁止新建独立任务',
          targetCheckinDays: 7,
        },
        'retained-independent',
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.activity.count({ where: { groupId } })).toBe(before);
    await expect(activities.get(owner, legacy.id)).rejects.toMatchObject({ status: 404 });
    expect(
      (await request(owner, 'checkins', { activityId: legacy.id, title: '旧入口', text: '正文' }))
        .status,
    ).toBe(404);
    const list = await activities.list(member, { groupId, page: 1, pageSize: 20 });
    expect(list.items.map((item) => item.id)).toEqual([taskId]);
    await expect(
      activities.list(outsider, { groupId, page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      plans.bind(outsider, planId, legacy.id, false, 'retained-bind-denied'),
    ).rejects.toMatchObject({ status: 404 });
    await plans.bind(owner, planId, legacy.id, false, 'retained-bind-legacy');
    expect((await activities.get(owner, legacy.id)).planId).toBe(planId);
  });

  it('retains DB authorization for normal file references after removing shelf access', async () => {
    const session = await db.uploadSession.create({
      data: {
        ownerId: owner,
        activityId: taskId,
        batchId: randomUUID(),
        requestKey: randomUUID(),
        requestHash: '0'.repeat(64),
        category: 'IMAGE',
        originalName: 'safe.png',
        mimeType: 'image/png',
        sizeBytes: 8,
        bucket: 'isolated',
        objectKey: randomUUID(),
        status: 'UPLOADED',
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    const file = await db.file.create({
      data: {
        uploadSessionId: session.id,
        ownerId: owner,
        activityId: taskId,
        bucket: 'isolated',
        objectKey: session.objectKey,
        originalName: 'safe.png',
        mimeType: 'image/png',
        sizeBytes: 8,
        category: 'IMAGE',
        status: 'BOUND',
        uploadedAt: new Date(),
      },
    });
    await db.activity.update({ where: { id: taskId }, data: { coverFileId: file.id } });
    expect(await files.metadata(file.id, member)).toMatchObject({ id: file.id });
    await expect(files.metadata(file.id, outsider)).rejects.toMatchObject({ status: 404 });
    await db.activity.update({ where: { id: taskId }, data: { coverFileId: null } });
    await db.file.update({ where: { id: file.id }, data: { activityId: null } });
    await db.uploadSession.update({ where: { id: session.id }, data: { activityId: null } });
    const book = await db.book.create({
      data: { title: '历史圈书架', createdByUserId: owner, contentFileId: file.id },
    });
    await db.groupBook.create({ data: { groupId, bookId: book.id, addedByUserId: owner } });
    await expect(files.metadata(file.id, member)).rejects.toMatchObject({ status: 404 });
    expect(await files.metadata(file.id, owner)).toMatchObject({ id: file.id });
  });
});
