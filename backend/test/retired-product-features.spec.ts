import { Test } from '@nestjs/testing';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { API_GLOBAL_PREFIX } from '../src/common/http/api-paths';
import type { RequestWithId } from '../src/common/http/request-id.middleware';
import { AccessGuard } from '../src/modules/auth/access.guard';
import { CompletionService } from '../src/modules/statistics/completion.service';
import { PlanService } from '../src/modules/plan/plan.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { MODULE_METADATA, GUARDS_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AppModule } from '../src/app.module';
import { RetiredFeatureGuard } from '../src/common/http/retired-feature.guard';
import { ActivityService } from '../src/modules/activity/activity.service';
import { CreateActivityDto } from '../src/modules/activity/activity.dto';
import { CheckinModule } from '../src/modules/checkin/checkin.module';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { UploadService } from '../src/modules/file/upload.service';
import { GroupCompletionController } from '../src/modules/statistics/completion.controller';
import { PlanController } from '../src/modules/plan/plan.controller';
import { UploadCategory } from '@prisma/client';

describe('retired product features', () => {
  it('does not mount books, makeup, signin HTTP or the signin websocket gateway', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule) as Array<{
      name: string;
    }>;
    expect(imports.map((entry) => entry.name)).not.toEqual(
      expect.arrayContaining(['BookModule', 'MakeupModule']),
    );
    expect(imports.some((entry) => ['BookModule', 'MakeupModule'].includes(entry.name))).toBe(
      false,
    );
    for (const key of [MODULE_METADATA.CONTROLLERS, MODULE_METADATA.PROVIDERS]) {
      const entries = Reflect.getMetadata(key, CheckinModule) as Array<{ name: string }>;
      expect(entries.some((entry) => entry.name.startsWith('Signin'))).toBe(false);
    }
  });

  it('closes legacy rule and unbind routes before invoking services', () => {
    for (const [target, method] of [
      [GroupCompletionController.prototype, 'configure'],
      [PlanController.prototype, 'unbind'],
    ] as const) {
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          Object.getOwnPropertyDescriptor(target, method)!.value as object,
        ),
      ).toContain(RetiredFeatureGuard);
    }
    try {
      new RetiredFeatureGuard().canActivate();
    } catch (error) {
      expect(error).toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' });
      return;
    }
    throw new Error('retired route was allowed');
  });

  it('rejects SIGNIN at the request boundary', () => {
    const dto = plainToInstance(CreateActivityDto, {
      type: 'SIGNIN',
      title: '旧签到',
      targetCheckinDays: 1,
    });
    expect(validateSync(dto).map((error) => error.property)).toContain('type');
    dto.type = 'CHECKIN';
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('keeps personal CHECKIN creation available', async () => {
    const service = Object.create(ActivityService.prototype) as ActivityService;
    await expect(
      service.assertCanCreate('user', {
        type: 'CHECKIN',
        title: '普通打卡',
        targetCheckinDays: 7,
      }),
    ).resolves.toBeUndefined();
  });

  it.each([
    { type: 'SIGNIN', groupId: null, planId: null },
    { type: 'CHECKIN', groupId: 'group', planId: null },
    { type: 'CHECKIN', groupId: null, planId: null, creationKey: 'personal-reading-v1' },
  ])('hides retired activity detail: %j', async (row) => {
    const service = Object.create(ActivityService.prototype) as ActivityService;
    Object.assign(service, { db: { activity: { findUnique: jest.fn().mockResolvedValue(row) } } });
    await expect(service.get('user', 'activity')).rejects.toMatchObject({ status: 404 });
  });

  it('rejects book and makeup writes before querying or consuming drafts', async () => {
    const service = Object.create(CheckinService.prototype) as CheckinService;
    const body = { activityId: 'activity', title: '标题' };
    await expect(
      service.create({ ...body, bookId: 'book' }, 'user', 'valid-key', 'request'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.create(body, 'user', 'valid-key', 'request', 'makeup'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it.each([{ type: 'SIGNIN' }, { type: 'CHECKIN', groupId: 'group' }])(
    'also rejects retired creation through internal/template transactions: %j',
    async (body) => {
      const service = Object.create(ActivityService.prototype) as ActivityService;
      const input = body as Parameters<ActivityService['assertCanCreate']>[1];
      await expect(service.assertCanCreate('user', input)).rejects.toMatchObject({ status: 400 });
      await expect(
        service.createInTransaction(undefined!, 'user', input, 'request', 'valid-key'),
      ).rejects.toMatchObject({ status: 400 });
    },
  );

  it('closes book document uploads but preserves profile image uploads', async () => {
    const service = Object.create(UploadService.prototype) as UploadService;
    const validate = jest.fn().mockReturnValue({ extension: 'png', mimeType: 'image/png' });
    Object.assign(service, { policy: { validate } });
    const input = {
      batchId: 'batch',
      category: UploadCategory.DOCUMENT,
      originalName: 'book.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
    };
    await expect(service.assertCanStart(input, 'user')).rejects.toMatchObject({ status: 400 });
    expect(validate).not.toHaveBeenCalled();
    await expect(
      service.assertCanStart({ ...input, category: UploadCategory.IMAGE }, 'user'),
    ).resolves.toMatchObject({ extension: 'png' });
  });
});

describe('retired legacy HTTP routes', () => {
  let app: INestApplication;
  let baseUrl: string;
  const configureGroup = jest.fn();
  const unbind = jest.fn();
  const listTasks = jest.fn().mockResolvedValue({ items: [], marker: 'active-plan-route' });
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [GroupCompletionController, PlanController],
      providers: [
        { provide: CompletionService, useValue: { configureGroup } },
        { provide: PlanService, useValue: { unbind, listTasks } },
        { provide: ContentSafetyDraftService, useValue: {} },
      ],
    })
      .overrideGuard(AccessGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<RequestWithId>().authUser = {
            id: 'test-user',
            status: 'ACTIVE',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
  });
  it('reaches an active route through the same /api prefix', async () => {
    const response = await fetch(`${baseUrl}/api/v1/plans/active-plan/tasks`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ marker: 'active-plan-route' });
    expect(listTasks).toHaveBeenCalledWith('test-user', 'active-plan', expect.anything());
  });
  it.each([
    ['PUT', '/api/v1/groups/legacy/completion-rule'],
    ['POST', '/api/v1/plans/legacy/tasks/legacy/unbind'],
  ])('returns 404 for %s %s without invoking a write', async (method, path) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(configureGroup).not.toHaveBeenCalled();
    expect(unbind).not.toHaveBeenCalled();
  });
});
