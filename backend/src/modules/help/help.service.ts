import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { HELP_WRITE_ROLES } from '../platform/platform-role.constants';
import { PlatformRoleService } from '../platform/platform-role.service';
import { ContentSafetyDraftService } from '../content-safety/content-safety-draft.service';
import {
  CreateHelpArticleDto,
  GuideStatusDto,
  HelpArticleQueryDto,
  HelpManageQueryDto,
  UpdateHelpArticleDto,
  UpdateHelpCategoryDto,
} from './help.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '帮助内容不存在', HttpStatus.NOT_FOUND);
const invalid = (message: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, message, HttpStatus.BAD_REQUEST);

@Injectable()
export class HelpService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly roles: PlatformRoleService,
    private readonly drafts: ContentSafetyDraftService,
  ) {}

  private async requireSuper(userId: string) {
    await this.roles.requireAny(userId, HELP_WRITE_ROLES, '无平台内容管理权限');
  }

  categories() {
    return this.db.helpCategory.findMany({
      where: { status: 'PUBLISHED' },
      select: { id: true, code: true, name: true, displayOrder: true },
      orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
    });
  }

  async articles(query: HelpArticleQueryDto) {
    const keyword = query.q?.trim();
    if (query.q !== undefined && !keyword)
      return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
    const where: Prisma.HelpArticleWhereInput = {
      status: 'PUBLISHED',
      category: {
        status: 'PUBLISHED',
        ...(query.categoryCode ? { code: query.categoryCode } : {}),
      },
      ...(keyword
        ? {
            OR: [
              { title: { contains: keyword, mode: 'insensitive' } },
              { content: { contains: keyword, mode: 'insensitive' } },
              { keywords: { has: keyword } },
            ],
          }
        : {}),
    };
    const [total, items] = await this.db.$transaction([
      this.db.helpArticle.count({ where }),
      this.db.helpArticle.findMany({
        where,
        select: {
          id: true,
          code: true,
          categoryId: true,
          title: true,
          displayOrder: true,
          publishedAt: true,
          updatedAt: true,
        },
        orderBy: [{ category: { displayOrder: 'asc' } }, { displayOrder: 'asc' }, { code: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async article(id: string) {
    const row = await this.db.helpArticle.findFirst({
      where: { id, status: 'PUBLISHED', category: { status: 'PUBLISHED' } },
      select: {
        id: true,
        code: true,
        categoryId: true,
        title: true,
        content: true,
        keywords: true,
        publishedAt: true,
        updatedAt: true,
      },
    });
    if (!row) throw hidden();
    return row;
  }

  async manageCategories(actorId: string) {
    await this.requireSuper(actorId);
    return this.db.helpCategory.findMany({ orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }] });
  }

  async updateCategory(
    actorId: string,
    id: string,
    body: UpdateHelpCategoryDto,
    requestId: string,
  ) {
    await this.requireSuper(actorId);
    const name = body.name?.trim();
    if (body.name !== undefined && !name) throw invalid('分类名不能为空');
    return this.db.$transaction(async (tx) => {
      const row = await tx.helpCategory.findUnique({ where: { id } });
      if (!row) throw hidden();
      const updated = await tx.helpCategory.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(body.displayOrder !== undefined ? { displayOrder: body.displayOrder } : {}),
          ...(body.status ? { status: body.status } : {}),
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'HELP_CATEGORY_UPDATED',
          targetType: 'HelpCategory',
          targetId: id,
          requestId,
          metadata: { fromStatus: row.status, toStatus: updated.status },
        },
        tx,
      );
      return updated;
    });
  }

  async manageArticles(actorId: string, query: HelpManageQueryDto) {
    await this.requireSuper(actorId);
    const where: Prisma.HelpArticleWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryCode ? { category: { code: query.categoryCode } } : {}),
      ...(query.q?.trim() ? { title: { contains: query.q.trim(), mode: 'insensitive' } } : {}),
    };
    const [total, items] = await this.db.$transaction([
      this.db.helpArticle.count({ where }),
      this.db.helpArticle.findMany({
        where,
        include: { category: { select: { code: true, name: true } } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async manageArticle(actorId: string, id: string) {
    await this.requireSuper(actorId);
    const row = await this.db.helpArticle.findUnique({ where: { id } });
    if (!row) throw hidden();
    return row;
  }

  async createArticle(actorId: string, body: CreateHelpArticleDto, requestId: string) {
    await this.requireSuper(actorId);
    const code = body.code.trim();
    const title = body.title.trim();
    const content = body.content.trim();
    if (!code || !title || !content) throw invalid('编号、标题和正文不能为空');
    return this.db.$transaction(async (tx) => {
      const category = await tx.helpCategory.findUnique({ where: { id: body.categoryId } });
      if (!category) throw hidden();
      const row = await tx.helpArticle.create({
        data: {
          code,
          categoryId: body.categoryId,
          title,
          content,
          keywords: body.keywords ?? [],
          displayOrder: body.displayOrder ?? 0,
          status: body.status ?? 'DRAFT',
          publishedAt: body.status === 'PUBLISHED' ? new Date() : null,
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'HELP_ARTICLE_CREATED',
          targetType: 'HelpArticle',
          targetId: row.id,
          requestId,
          metadata: { code, status: row.status },
        },
        tx,
      );
      return row;
    });
  }

  async updateArticle(
    actorId: string,
    id: string,
    body: UpdateHelpArticleDto,
    requestId: string,
    retryDraft?: { id: string; updatedAt: Date; expiresAt: Date },
  ) {
    await this.requireSuper(actorId);
    const title = body.title?.trim();
    const content = body.content?.trim();
    if ((body.title !== undefined && !title) || (body.content !== undefined && !content))
      throw invalid('标题和正文不能为空');
    if (!(await this.db.helpArticle.findUnique({ where: { id } }))) throw hidden();
    if (
      body.categoryId &&
      !(await this.db.helpCategory.findUnique({ where: { id: body.categoryId } }))
    )
      throw hidden();
    return this.db.$transaction(async (tx) => {
      const before = await tx.helpArticle.findUnique({ where: { id } });
      if (!before) throw hidden();
      if (
        body.categoryId &&
        !(await tx.helpCategory.findUnique({ where: { id: body.categoryId } }))
      )
        throw hidden();
      if (retryDraft) {
        const consumed = await tx.$executeRaw`
          DELETE FROM content_safety_drafts WHERE id=${retryDraft.id}::uuid
            AND user_id=${actorId}::uuid AND kind='HELP_EDIT' AND target_id=${id}::uuid
            AND updated_at=${retryDraft.updatedAt} AND expires_at>CURRENT_TIMESTAMP`;
        if (consumed !== 1)
          throw new AppException(ErrorCode.CONFLICT, '修改稿已变化或过期', HttpStatus.CONFLICT);
      }
      const updated = await tx.helpArticle.update({
        where: { id },
        data: {
          ...(body.categoryId ? { categoryId: body.categoryId } : {}),
          ...(title !== undefined ? { title } : {}),
          ...(content !== undefined ? { content } : {}),
          ...(body.keywords !== undefined ? { keywords: body.keywords } : {}),
          ...(body.displayOrder !== undefined ? { displayOrder: body.displayOrder } : {}),
          ...(body.status
            ? {
                status: body.status,
                publishedAt:
                  body.status === 'PUBLISHED' && before.status !== 'PUBLISHED'
                    ? new Date()
                    : before.publishedAt,
              }
            : {}),
        },
      });
      await this.audit.write(
        {
          actorId,
          action: 'HELP_ARTICLE_UPDATED',
          targetType: 'HelpArticle',
          targetId: id,
          requestId,
          metadata: { fromStatus: before.status, toStatus: updated.status },
        },
        tx,
      );
      return updated;
    });
  }

  async updateArticleDraft(
    actorId: string,
    id: string,
    draftId: string,
    body: UpdateHelpArticleDto,
  ) {
    await this.requireSuper(actorId);
    const draft = await this.drafts.detail(actorId, draftId);
    if (draft.kind !== 'HELP_EDIT' || draft.targetId !== id) throw hidden();
    await this.drafts.replaceHelp(actorId, draftId, id, body);
    return { id: draftId };
  }

  async retryArticleDraft(actorId: string, id: string, draftId: string, requestId: string) {
    await this.requireSuper(actorId);
    const draft = await this.drafts.detail(actorId, draftId);
    if (draft.kind !== 'HELP_EDIT' || draft.targetId !== id) throw hidden();
    return this.updateArticle(
      actorId,
      id,
      draft.snapshot as UpdateHelpArticleDto,
      requestId,
      draft,
    );
  }

  async guide(userId: string) {
    const state = await this.db.onboardingGuideState.findUnique({ where: { userId } });
    return {
      currentGuideVersion: 1,
      guideVersion: state?.guideVersion ?? null,
      guideStatus: state?.guideStatus ?? null,
      updatedAt: state?.updatedAt ?? null,
      shouldShow: !state || state.guideVersion < 1,
    };
  }

  async putGuide(userId: string, body: GuideStatusDto) {
    if (body.guideVersion !== 1) throw invalid('引导版本无效');
    const state = await this.db.onboardingGuideState.upsert({
      where: { userId },
      create: { userId, guideVersion: 1, guideStatus: body.guideStatus },
      update: { guideVersion: 1, guideStatus: body.guideStatus },
    });
    return {
      currentGuideVersion: 1,
      guideVersion: state.guideVersion,
      guideStatus: state.guideStatus,
      updatedAt: state.updatedAt,
      shouldShow: false,
    };
  }
}
