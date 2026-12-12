import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { dateValue } from './completion-business-day';
import { CompletionFactService } from './completion-fact.service';

const DAY_MS = 86_400_000;

@Injectable()
export class CompletionCalibrationService {
  constructor(
    private readonly db: PrismaService,
    private readonly facts: CompletionFactService = new CompletionFactService(),
  ) {}

  async rebuildGroup(groupId: string, from: string, to: string) {
    const fromDate = dateValue(from);
    const toDate = dateValue(to);
    const days = Math.round((toDate.getTime() - fromDate.getTime()) / DAY_MS) + 1;
    if (days < 1 || days > 366) throw new Error('Date range must contain 1–366 days');
    const group = await this.db.group.findUnique({ where: { id: groupId }, select: { id: true } });
    if (!group) throw new Error('Group not found');
    const members = await this.db.groupMember.findMany({
      where: { groupId },
      select: { userId: true },
    });
    const tasks = await this.db.activity.findMany({
      where: { groupId, type: 'CHECKIN' },
      select: { id: true },
    });
    const plans = await this.db.plan.findMany({ where: { groupId }, select: { id: true } });
    let processed = 0;
    for (let utc = fromDate.getTime(); utc <= toDate.getTime(); utc += DAY_MS) {
      const day = new Date(utc).toISOString().slice(0, 10);
      for (const member of members) {
        await this.db.$transaction(
          async (tx) => {
            for (const task of tasks) await this.facts.task(tx, task.id, member.userId, day);
            for (const plan of plans) await this.facts.plan(tx, plan.id, member.userId, day);
            await this.facts.group(tx, groupId, member.userId, day);
          },
          { timeout: 30_000 },
        );
        processed++;
      }
    }
    return {
      groupId,
      from,
      to,
      days,
      members: members.length,
      tasks: tasks.length,
      plans: plans.length,
      processedMemberDays: processed,
    };
  }
}
