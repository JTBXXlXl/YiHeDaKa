import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { withDeadlockRetry } from '../../common/db/with-deadlock-retry';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { validTimezone } from '../activity/activity-rule.policy';
import { businessDateAt, dateValue, nextBusinessDate } from './completion-business-day';
import { CompletionFactService, type CompletionFact } from './completion-fact.service';
import type { GroupCompletionRuleDto } from './completion.dto';

const hidden = () =>
  new AppException(ErrorCode.RESOURCE_NOT_FOUND, '资源不存在', HttpStatus.NOT_FOUND);
const forbidden = () => new AppException(ErrorCode.FORBIDDEN, '无操作权限', HttpStatus.FORBIDDEN);
const invalid = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, '完成规则参数无效', HttpStatus.BAD_REQUEST);
type Scope = 'TASK' | 'PLAN' | 'GROUP';
type StoredRule = {
  groupId: string;
  enabled: boolean;
  timezone: string;
  taskIds: string[];
  version: number;
  effectiveBusinessDate: Date;
};

@Injectable()
export class CompletionService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly facts: CompletionFactService,
  ) {}

  private async groupMember(tx: Prisma.TransactionClient, groupId: string, userId: string) {
    const group = await tx.group.findUnique({ where: { id: groupId } });
    const member = await tx.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (!group || group.status !== 'ACTIVE' || member?.status !== 'ACTIVE') throw hidden();
    return member;
  }

  private response(scopeType: Scope, scopeId: string, day: string, fact: CompletionFact | null) {
    return {
      scopeType,
      scopeId,
      businessDate: day,
      state:
        !fact && scopeType === 'GROUP'
          ? 'NOT_CONFIGURED'
          : !fact?.required
            ? 'NOT_REQUIRED'
            : fact.completed
              ? 'COMPLETED'
              : 'INCOMPLETE',
      ruleVersion: fact?.ruleVersion ?? null,
      requiredTaskCount: fact?.requiredTaskIds.length ?? 0,
      completedTaskCount: fact?.completedTaskIds.length ?? 0,
      validSubmissionCount: fact?.validSubmissionCount ?? 0,
    };
  }

  async get(scope: Scope, id: string, userId: string, requestedDay?: string) {
    return withDeadlockRetry(() =>
      this.db.$transaction(async (tx) => {
        let timezone = 'Asia/Shanghai';
        if (scope === 'TASK') {
          const task = await tx.activity.findUnique({
            where: { id },
            include: { members: { where: { userId } } },
          });
          if (!task || task.type !== 'CHECKIN') throw hidden();
          if (task.groupId) await this.groupMember(tx, task.groupId, userId);
          else if (task.members[0]?.status !== 'ACTIVE') throw hidden();
          timezone = task.timezone;
        } else if (scope === 'PLAN') {
          const plan = await tx.plan.findUnique({ where: { id } });
          if (!plan || plan.status === 'DRAFT') throw hidden();
          await this.groupMember(tx, plan.groupId, userId);
          timezone = plan.timezone;
        } else {
          await this.groupMember(tx, id, userId);
          const rules = await tx.$queryRaw<Array<{ timezone: string }>>`
          SELECT timezone FROM group_completion_rules WHERE group_id=${id}::uuid`;
          timezone = rules[0]?.timezone ?? timezone;
        }
        const day = requestedDay ?? businessDateAt(new Date(), timezone);
        try {
          dateValue(day);
        } catch {
          throw invalid();
        }
        const fact =
          scope === 'TASK'
            ? await this.facts.task(tx, id, userId, day)
            : scope === 'PLAN'
              ? await this.facts.plan(tx, id, userId, day)
              : await this.facts.group(tx, id, userId, day);
        return this.response(scope, id, day, fact);
      }),
    );
  }

  async configureGroup(
    groupId: string,
    userId: string,
    legacyBody: GroupCompletionRuleDto,
    requestId: string,
  ) {
    // Retain the authenticated legacy endpoint without allowing required tasks to return.
    const body = { ...legacyBody, enabled: false, taskIds: [] as string[] };
    const timezone = validTimezone(body.timezone);
    if (body.taskIds.length > 100 || (body.enabled && body.taskIds.length === 0)) throw invalid();
    return withDeadlockRetry(() =>
      this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM groups WHERE id=${groupId}::uuid FOR UPDATE`;
        const member = await this.groupMember(tx, groupId, userId);
        if (member.role !== 'OWNER') throw forbidden();
        const tasks = await tx.activity.findMany({
          where: { id: { in: body.taskIds } },
          select: { id: true, groupId: true, type: true },
        });
        if (
          tasks.length !== body.taskIds.length ||
          tasks.some((task) => task.groupId !== groupId || task.type !== 'CHECKIN')
        )
          throw invalid();
        const previous = await tx.$queryRaw<StoredRule[]>`
        SELECT group_id AS "groupId",enabled,timezone,task_ids AS "taskIds",version,
          effective_business_date AS "effectiveBusinessDate"
        FROM group_completion_rules WHERE group_id=${groupId}::uuid FOR UPDATE`;
        const old = previous[0];
        const taskIds = [...body.taskIds].sort();
        if (
          old &&
          old.enabled === body.enabled &&
          old.timezone === timezone &&
          JSON.stringify([...old.taskIds].sort()) === JSON.stringify(taskIds)
        )
          return old;
        const version = (old?.version ?? 0) + 1;
        const effectiveDay = nextBusinessDate(new Date(), timezone);
        await tx.$executeRaw`
        INSERT INTO group_completion_rules (group_id,enabled,timezone,task_ids,version,effective_business_date)
        VALUES (${groupId}::uuid,${body.enabled},${timezone},${taskIds}::uuid[],${version},${effectiveDay}::date)
        ON CONFLICT (group_id) DO UPDATE SET enabled=EXCLUDED.enabled,timezone=EXCLUDED.timezone,
          task_ids=EXCLUDED.task_ids,version=EXCLUDED.version,
          effective_business_date=EXCLUDED.effective_business_date,updated_at=CURRENT_TIMESTAMP`;
        await tx.$executeRaw`
        INSERT INTO group_completion_rule_versions
          (id,group_id,version,enabled,timezone,task_ids,effective_business_date)
        VALUES (gen_random_uuid(),${groupId}::uuid,${version},${body.enabled},${timezone},
          ${taskIds}::uuid[],${effectiveDay}::date)`;
        await this.audit.write(
          {
            actorId: userId,
            action: 'GROUP_COMPLETION_RULE_UPDATED',
            targetType: 'Group',
            targetId: groupId,
            requestId,
            metadata: { enabled: body.enabled, version, taskCount: taskIds.length, effectiveDay },
          },
          tx,
        );
        return {
          groupId,
          enabled: body.enabled,
          timezone,
          taskIds,
          version,
          effectiveBusinessDate: dateValue(effectiveDay),
        };
      }),
    );
  }
}
