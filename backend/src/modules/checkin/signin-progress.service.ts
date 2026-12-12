import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityType, GroupMemberStatus, GroupStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { SigninMemberFilter, type SigninMemberQueryDto } from './signin-progress.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '签到场次不存在', HttpStatus.NOT_FOUND);

@Injectable()
export class SigninProgressService {
  constructor(private readonly db: PrismaService) {}

  async assertOrganizer(sessionId: string, userId: string) {
    const session = await this.db.checkinSession.findUnique({
      where: { id: sessionId },
      include: {
        activity: {
          include: {
            members: { where: { userId } },
            group: { include: { members: { where: { userId } } } },
          },
        },
      },
    });
    const activity = session?.activity;
    if (
      !session ||
      !activity ||
      activity.type !== ActivityType.SIGNIN ||
      activity.ownerId !== userId ||
      activity.members[0]?.status !== 'ACTIVE' ||
      (activity.group &&
        (activity.group.status !== GroupStatus.ACTIVE ||
          activity.group.members[0]?.status !== GroupMemberStatus.ACTIVE))
    )
      throw hidden();
    return session;
  }

  async progress(sessionId: string, userId: string) {
    const session = await this.assertOrganizer(sessionId, userId);
    const rows = await this.db.$queryRaw<Array<{ expected: bigint; signed: bigint }>>`
      SELECT count(*) AS expected, count(r.id) AS signed
      FROM activity_members am
      JOIN users u ON u.id = am.user_id
      LEFT JOIN signin_records r ON r.session_id = ${sessionId}::uuid AND r.user_id = am.user_id
      WHERE am.activity_id = ${session.activityId}::uuid
        AND am.status = 'ACTIVE'::"ActivityMemberStatus"
        AND u.status = 'ACTIVE'::"UserStatus"
        AND (${session.activity.groupId}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM group_members gm WHERE gm.group_id = ${session.activity.groupId}::uuid
            AND gm.user_id = am.user_id AND gm.status = 'ACTIVE'::"GroupMemberStatus"
        ))
    `;
    const expected = Number(rows[0].expected);
    const signed = Number(rows[0].signed);
    return {
      sessionId,
      status: session.status,
      expected,
      signed,
      unsigned: expected - signed,
      completionRate: expected ? Math.round((signed * 10000) / expected) / 100 : 0,
      updatedAt: new Date(),
    };
  }

  async members(sessionId: string, userId: string, query: SigninMemberQueryDto) {
    const session = await this.assertOrganizer(sessionId, userId);
    const filter =
      query.status === SigninMemberFilter.SIGNED
        ? Prisma.sql`AND r.id IS NOT NULL`
        : query.status === SigninMemberFilter.UNSIGNED
          ? Prisma.sql`AND r.id IS NULL`
          : Prisma.empty;
    const base = Prisma.sql`
      FROM activity_members am
      JOIN users u ON u.id = am.user_id
      LEFT JOIN signin_records r ON r.session_id = ${sessionId}::uuid AND r.user_id = am.user_id
      WHERE am.activity_id = ${session.activityId}::uuid
        AND am.status = 'ACTIVE'::"ActivityMemberStatus"
        AND u.status = 'ACTIVE'::"UserStatus"
        AND (${session.activity.groupId}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM group_members gm WHERE gm.group_id = ${session.activity.groupId}::uuid
            AND gm.user_id = am.user_id AND gm.status = 'ACTIVE'::"GroupMemberStatus"
        )) ${filter}
    `;
    const offset = (query.page - 1) * query.pageSize;
    const [counts, rows] = await this.db.$transaction(
      [
        this.db.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT count(*) AS total ${base}`),
        this.db.$queryRaw<
          Array<{
            user_id: string;
            nickname: string | null;
            signed_at: Date | null;
            source: string | null;
          }>
        >(Prisma.sql`
        SELECT am.user_id, u.nickname, r.signed_at, r.source ${base}
        ORDER BY am.joined_at ASC NULLS LAST, am.user_id ASC
        LIMIT ${query.pageSize} OFFSET ${offset}
      `),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      items: rows.map((row) => ({
        userId: row.user_id,
        nickname: row.nickname,
        status: row.signed_at ? 'SIGNED' : 'UNSIGNED',
        signedAt: row.signed_at,
        source: row.source,
      })),
      total: Number(counts[0].total),
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
