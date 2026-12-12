import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SummaryService } from '../statistics/summary.service';

export interface RecordExportFilters {
  from: string;
  to: string;
  memberId?: string;
}

@Injectable()
export class ExportSourceService {
  constructor(
    private readonly db: PrismaService,
    private readonly summary: SummaryService,
  ) {}

  private where(activityId: string, filters: RecordExportFilters, cursor?: string) {
    return {
      activityId,
      status: 'VALID' as const,
      targetDate: {
        gte: new Date(`${filters.from}T00:00:00.000Z`),
        lte: new Date(`${filters.to}T00:00:00.000Z`),
      },
      ...(filters.memberId ? { userId: filters.memberId } : {}),
      ...(cursor ? { id: { gt: cursor } } : {}),
    };
  }
  async count(
    actorId: string,
    activityId: string,
    filters: RecordExportFilters,
    includePhone: boolean,
  ): Promise<number> {
    await this.summary.assertActivityExportAccess(
      actorId,
      activityId,
      filters.from,
      filters.to,
      includePhone,
    );
    return this.db.checkinSubmission.count({ where: this.where(activityId, filters) });
  }
  async batch(
    actorId: string,
    activityId: string,
    filters: RecordExportFilters,
    includePhone: boolean,
    cursor?: string,
  ) {
    await this.summary.assertActivityExportAccess(
      actorId,
      activityId,
      filters.from,
      filters.to,
      includePhone,
    );
    const submissions = await this.db.checkinSubmission.findMany({
      where: this.where(activityId, filters, cursor),
      select: {
        id: true,
        userId: true,
        targetDate: true,
        submittedAt: true,
        currentVersion: true,
        user: { select: { nickname: true } },
        versions: {
          select: { versionNo: true, title: true, contentText: true, _count: { select: { files: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: 50,
    });
    const phones = new Map<string, string>();
    if (includePhone && submissions.length) {
      const rows = await this.db.userPhoneBinding.findMany({
        where: { status: 'ACTIVE', userId: { in: submissions.map((row) => row.userId) } },
        select: { userId: true, phoneMasked: true },
      });
      for (const row of rows) phones.set(row.userId, row.phoneMasked);
    }
    return {
      items: submissions.map((row) => {
        const version = row.versions.find((v) => v.versionNo === row.currentVersion);
        return {
          nickname: row.user.nickname,
          ...(includePhone ? { phoneMasked: phones.get(row.userId) ?? null } : {}),
          date: row.targetDate.toISOString().slice(0, 10),
          completedStatus: 'COMPLETED',
          submittedAt: row.submittedAt,
          textSummary: version?.contentText?.slice(0, 200) ?? '',
          title: version?.title ?? '',
          fileCount: version?._count.files ?? 0,
        };
      }),
      nextCursor: submissions.length === 50 ? submissions[49].id : null,
    };
  }
}
