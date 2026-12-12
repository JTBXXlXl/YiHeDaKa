import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CompletionCalibrationService } from './completion-calibration.service';

@Injectable()
export class CompletionLeaderboardCalibrationService {
  constructor(private readonly db: PrismaService) {}

  async drift(groupId: string, from: string, to: string) {
    const rows = await this.db.$queryRaw<Array<{ mismatches: bigint }>>`
      WITH scoped AS (
        SELECT f.* FROM completion_facts f
        LEFT JOIN activities a ON f.scope_type='TASK' AND a.id=f.scope_id
        LEFT JOIN plans p ON f.scope_type='PLAN' AND p.id=f.scope_id
        WHERE f.metric_version=2 AND f.business_date BETWEEN ${from}::date AND ${to}::date
          AND ((f.scope_type='TASK' AND a.group_id=${groupId}::uuid)
            OR (f.scope_type='PLAN' AND p.group_id=${groupId}::uuid))
      ), group_counts AS (
        SELECT f.user_id,f.business_date,SUM(f.leaderboard_submission_count)::int AS count,
          MAX(f.last_eligible_submission_at) AS last_eligible_at
        FROM completion_facts f JOIN activities a ON a.id=f.scope_id
        WHERE f.scope_type='TASK' AND f.metric_version=2 AND a.group_id=${groupId}::uuid
          AND f.business_date BETWEEN ${from}::date AND ${to}::date
        GROUP BY f.user_id,f.business_date
      ), group_keys AS (
        SELECT user_id,business_date FROM group_counts
        UNION
        SELECT user_id,business_date FROM completion_facts
        WHERE scope_type='GROUP' AND scope_id=${groupId}::uuid AND metric_version=2
          AND business_date BETWEEN ${from}::date AND ${to}::date
      ), bad_scope AS (
        SELECT 1 FROM scoped f LEFT JOIN completion_leaderboard_daily d
          ON d.scope_type=f.scope_type AND d.scope_id=f.scope_id AND d.user_id=f.user_id
          AND d.business_date=f.business_date AND d.metric_version=2
        WHERE d.scope_id IS NULL OR d.required IS DISTINCT FROM f.required
          OR d.completed IS DISTINCT FROM f.completed
          OR d.leaderboard_eligible IS DISTINCT FROM f.leaderboard_eligible
          OR d.streak_eligible IS DISTINCT FROM f.streak_eligible
          OR d.leaderboard_submission_count IS DISTINCT FROM f.leaderboard_submission_count
          OR d.last_eligible_submission_at IS DISTINCT FROM f.last_eligible_submission_at
          OR d.daily_completed_at IS DISTINCT FROM f.daily_completed_at
          OR d.rule_version IS DISTINCT FROM f.rule_version
      ), bad_group AS (
        SELECT 1 FROM group_keys k LEFT JOIN group_counts c
          ON c.user_id=k.user_id AND c.business_date=k.business_date
        LEFT JOIN completion_leaderboard_daily d
          ON d.scope_type='GROUP' AND d.scope_id=${groupId}::uuid AND d.user_id=k.user_id
          AND d.business_date=k.business_date AND d.metric_version=2
        LEFT JOIN completion_facts f ON f.scope_type='GROUP' AND f.scope_id=${groupId}::uuid
          AND f.user_id=k.user_id AND f.business_date=k.business_date AND f.metric_version=2
        WHERE d.scope_id IS NULL OR d.leaderboard_submission_count IS DISTINCT FROM COALESCE(c.count,0)
          OR d.last_eligible_submission_at IS DISTINCT FROM c.last_eligible_at
          OR d.daily_completed_at IS DISTINCT FROM f.daily_completed_at
          OR d.rule_version IS DISTINCT FROM f.rule_version
          OR d.required IS DISTINCT FROM COALESCE(f.required,false)
          OR d.completed IS DISTINCT FROM COALESCE(f.completed,false)
          OR d.leaderboard_eligible IS DISTINCT FROM COALESCE(f.leaderboard_eligible,false)
          OR d.streak_eligible IS DISTINCT FROM COALESCE(f.streak_eligible,false)
      )
      SELECT (SELECT COUNT(*) FROM bad_scope)+(SELECT COUNT(*) FROM bad_group) AS mismatches`;
    return Number(rows[0]?.mismatches ?? 0);
  }

  async rebuild(groupId: string, from: string, to: string) {
    const before = await this.drift(groupId, from, to);
    const rebuilt = await new CompletionCalibrationService(this.db).rebuildGroup(groupId, from, to);
    const after = await this.drift(groupId, from, to);
    if (after) throw new Error(`Completion leaderboard projection drift remains: ${after}`);
    return { ...rebuilt, driftBefore: before, driftAfter: after };
  }
}
