import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { HelpService } from '../src/modules/help/help.service';
import { PlatformRoleService } from '../src/modules/platform/platform-role.service';
import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';

describe('M7-BE-01 help center', () => {
  const db = new PrismaClient();
  const audit = new AuditService(db as unknown as PrismaService);
  const help = new HelpService(
    db as unknown as PrismaService,
    audit,
    new PlatformRoleService(db as unknown as PrismaService, audit),
    {} as ContentSafetyDraftService,
  );
  const readerId = randomUUID();
  const superId = randomUUID();
  const articleCode = `TEST_${randomUUID().replaceAll('-', '').slice(0, 24)}`;
  let articleId: string;

  beforeAll(async () => {
    await db.$connect();
    await db.user.createMany({
      data: [
        { id: readerId, openid: `help-${readerId}` },
        { id: superId, openid: `help-${superId}` },
      ],
    });
    await db.platformUserRole.create({ data: { userId: superId, role: 'PLATFORM_SUPER' } });
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: superId } });
    await db.helpArticle.deleteMany({ where: { code: articleCode } });
    await db.onboardingGuideState.deleteMany({ where: { userId: { in: [readerId, superId] } } });
    await db.platformUserRole.deleteMany({ where: { userId: superId } });
    await db.user.deleteMany({ where: { id: { in: [readerId, superId] } } });
    await db.$disconnect();
  });

  it('seeds six categories and public articles with stable ordering and search', async () => {
    expect((await help.categories()).map((row) => row.code)).toEqual([
      'GETTING_STARTED',
      'CREATE_ACTIVITY',
      'CHECKIN_FILES',
      'REMINDER_MAKEUP',
      'PRIVACY_ACCOUNT',
      'FAQ',
    ]);
    const list = await help.articles({ page: 1, pageSize: 30 });
    expect(list.total).toBe(17);
    expect(
      (await help.articles({ page: 1, pageSize: 20, q: '补卡' })).items.length,
    ).toBeGreaterThan(0);
    expect((await help.article(list.items[0].id)).content.length).toBeGreaterThan(0);
  });

  it('requires a WeChat user platform super role for writes and hides drafts and hidden categories', async () => {
    const category = await db.helpCategory.findUniqueOrThrow({ where: { code: 'FAQ' } });
    await expect(
      help.createArticle(
        readerId,
        { code: articleCode, categoryId: category.id, title: '草稿', content: '草稿内容' },
        'req-no-role',
      ),
    ).rejects.toMatchObject({ status: 403 });
    const created = await help.createArticle(
      superId,
      { code: articleCode, categoryId: category.id, title: '草稿', content: '草稿内容' },
      'req-create',
    );
    articleId = created.id;
    await expect(help.article(articleId)).rejects.toMatchObject({ status: 404 });
    await help.updateArticle(superId, articleId, { status: 'PUBLISHED' }, 'req-publish');
    expect((await help.article(articleId)).title).toBe('草稿');
    await help.updateCategory(superId, category.id, { status: 'HIDDEN' }, 'req-hide-category');
    try {
      await expect(help.article(articleId)).rejects.toMatchObject({ status: 404 });
      expect((await help.articles({ page: 1, pageSize: 30, categoryCode: 'FAQ' })).total).toBe(0);
      expect(
        (await help.manageArticles(superId, { page: 1, pageSize: 30, categoryCode: 'FAQ' })).total,
      ).toBeGreaterThan(0);
    } finally {
      await help.updateCategory(
        superId,
        category.id,
        { status: 'PUBLISHED' },
        'req-restore-category',
      );
    }
    expect(
      await db.auditLog.count({ where: { actorId: superId, targetId: articleId } }),
    ).toBeGreaterThanOrEqual(2);
  });

  it('tracks completion or dismissal for the current guide version per user', async () => {
    expect((await help.guide(readerId)).shouldShow).toBe(true);
    expect(
      (await help.putGuide(readerId, { guideVersion: 1, guideStatus: 'DISMISSED' })).shouldShow,
    ).toBe(false);
    expect((await help.guide(readerId)).guideStatus).toBe('DISMISSED');
    await expect(
      help.putGuide(readerId, { guideVersion: 2, guideStatus: 'COMPLETED' }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await help.guide(superId)).shouldShow).toBe(true);
  });
});
