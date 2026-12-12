import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { OPTIONAL_DEPS_METADATA, PARAMTYPES_METADATA } from '@nestjs/common/constants';
import { PrismaService } from '../src/database/prisma.service';
import { ActivityService } from '../src/modules/activity/activity.service';
import { CheckinService } from '../src/modules/checkin/checkin.service';
import { CheckinInteractionService } from '../src/modules/checkin/checkin-interaction.service';
import { CheckinLifecycleService } from '../src/modules/checkin/checkin-lifecycle.service';
import { CheckinFeedService } from '../src/modules/checkin/checkin-feed.service';
import { CheckinHistoryService } from '../src/modules/checkin/checkin-history.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { FileService } from '../src/modules/file/file.service';
import { FileReviewService } from '../src/modules/file/file-review.service';
import { UploadService } from '../src/modules/file/upload.service';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';
import { ContentSafetyService } from '../src/modules/content-safety/content-safety.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { GroupService } from '../src/modules/group/group.service';
import { GroupMemberCategoryService } from '../src/modules/group/group-member-category.service';
import { GroupMemberAudioAccessService } from '../src/modules/group/group-member-audio-access.service';
import { GroupMemberCheckinService } from '../src/modules/group/group-member-checkin.service';
import { PlanService } from '../src/modules/plan/plan.service';
import { TemplateService } from '../src/modules/template/template.service';
import { UserProfileService } from '../src/modules/user/user-profile.service';
import { HelpService } from '../src/modules/help/help.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';
import { GroupActivityAccessModule } from '../src/modules/group/group-activity-access.service';
import { ContentSafetyModule } from '../src/modules/content-safety/content-safety.module';
import { HelpModule } from '../src/modules/help/help.module';

describe('M8 content safety wiring', () => {
  it('requires the private draft provider for live content checks', async () => {
    const parameters = Reflect.getMetadata(PARAMTYPES_METADATA, ContentSafetyService) as unknown[];
    const draftIndex = parameters.indexOf(ContentSafetyDraftService);
    const optional = (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, ContentSafetyService) ??
      []) as number[];
    expect(draftIndex).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(draftIndex);
    await expect(
      Test.createTestingModule({
        providers: [
          ContentSafetyService,
          { provide: PrismaService, useValue: {} },
          { provide: ConfigService, useValue: {} },
        ],
      }).compile(),
    ).rejects.toThrow(/ContentSafetyDraftService/);
  });
  const dependencies = [
    { provide: PrismaService, useValue: {} },
    { provide: AvatarUrlPresenter, useValue: {} },
  ];

  it('refuses to start profile writes without the safety provider', async () => {
    await expect(
      Test.createTestingModule({ providers: [UserProfileService, ...dependencies] }).compile(),
    ).rejects.toThrow(/ContentSafetyService/);
  });

  it('starts when the safety provider is wired', async () => {
    const module = await Test.createTestingModule({
      providers: [
        UserProfileService,
        ...dependencies,
        { provide: ContentSafetyService, useValue: { assertTextAllowed: jest.fn() } },
      ],
    }).compile();
    expect(module.get(UserProfileService)).toBeInstanceOf(UserProfileService);
    await module.close();
  });

  it.each([
    UserProfileService,
    GroupService,
    GroupMemberCategoryService,
    ActivityService,
    PlanService,
    TemplateService,
    CheckinService,
    CheckinLifecycleService,
    CheckinInteractionService,
  ])('%p requires the content safety provider', (service) => {
    const parameters = Reflect.getMetadata(PARAMTYPES_METADATA, service) as unknown[];
    const safetyIndex = parameters.indexOf(ContentSafetyService);
    const optional = (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, service) ?? []) as number[];
    expect(safetyIndex).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(safetyIndex);
  });

  it.each([
    ActivityService,
    GroupService,
    CheckinFeedService,
    CheckinHistoryService,
    CheckinInteractionService,
    GroupMemberCheckinService,
    GroupMemberAudioAccessService,
    AvatarUrlPresenter,
    FileService,
    FileReviewService,
    UploadService,
  ])('%p requires configuration for media safety gates', (service) => {
    const parameters = Reflect.getMetadata(PARAMTYPES_METADATA, service) as unknown[];
    const configIndex = parameters.indexOf(ConfigService);
    const optional = (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, service) ?? []) as number[];
    expect(configIndex).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(configIndex);
  });

  it('requires the asynchronous media review provider for uploads', () => {
    const parameters = Reflect.getMetadata(PARAMTYPES_METADATA, UploadService) as unknown[];
    const reviewIndex = parameters.indexOf(WechatMediaReviewService);
    const optional = (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, UploadService) ?? []) as number[];
    expect(reviewIndex).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(reviewIndex);
  });

  it('refuses to start HelpService without ContentSafetyDraftService', async () => {
    await expect(
      Test.createTestingModule({
        providers: [
          HelpService,
          { provide: PrismaService, useValue: {} },
          { provide: AuditService, useValue: {} },
          { provide: PlatformRoleService, useValue: {} },
        ],
      }).compile(),
    ).rejects.toThrow(/ContentSafetyDraftService/);
  });

  it('wires ContentSafetyModule into HelpModule and GroupActivityAccessModule', () => {
    const helpImports = (Reflect.getMetadata('imports', HelpModule) ?? []) as unknown[];
    const accessImports = (Reflect.getMetadata('imports', GroupActivityAccessModule) ??
      []) as unknown[];
    expect(helpImports).toContain(ContentSafetyModule);
    expect(accessImports).toContain(ContentSafetyModule);
  });
});
