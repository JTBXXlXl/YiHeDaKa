INSERT INTO completion_leaderboard_daily
  (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
   leaderboard_eligible,streak_eligible,leaderboard_submission_count,
   last_eligible_submission_at,daily_completed_at,rule_version,source_updated_at)
SELECT scope_type,scope_id,user_id,business_date,metric_version,required,completed,
  leaderboard_eligible,streak_eligible,leaderboard_submission_count,
  last_eligible_submission_at,daily_completed_at,rule_version,updated_at
FROM completion_facts WHERE scope_type IN ('TASK','PLAN') AND metric_version=2
ON CONFLICT (scope_type,scope_id,user_id,business_date,metric_version) DO NOTHING;

WITH task_totals AS (
  SELECT a.group_id AS scope_id,f.user_id,f.business_date,
    SUM(f.leaderboard_submission_count)::int AS count,
    MAX(f.last_eligible_submission_at) AS last_eligible_submission_at,
    MAX(f.updated_at) AS source_updated_at
  FROM completion_facts f JOIN activities a ON a.id=f.scope_id
  WHERE f.scope_type='TASK' AND f.metric_version=2 AND a.group_id IS NOT NULL
  GROUP BY a.group_id,f.user_id,f.business_date
), keys AS (
  SELECT scope_id,user_id,business_date FROM task_totals
  UNION
  SELECT scope_id,user_id,business_date FROM completion_facts
  WHERE scope_type='GROUP' AND metric_version=2
)
INSERT INTO completion_leaderboard_daily
  (scope_type,scope_id,user_id,business_date,metric_version,required,completed,
   leaderboard_eligible,streak_eligible,leaderboard_submission_count,
   last_eligible_submission_at,daily_completed_at,rule_version,source_updated_at)
SELECT 'GROUP',k.scope_id,k.user_id,k.business_date,2,
  COALESCE(g.required,false),COALESCE(g.completed,false),
  COALESCE(g.leaderboard_eligible,false),COALESCE(g.streak_eligible,false),
  COALESCE(t.count,0),t.last_eligible_submission_at,g.daily_completed_at,g.rule_version,
  GREATEST(COALESCE(t.source_updated_at,'-infinity'::timestamptz),
           COALESCE(g.updated_at,'-infinity'::timestamptz))
FROM keys k
LEFT JOIN task_totals t ON t.scope_id=k.scope_id AND t.user_id=k.user_id AND t.business_date=k.business_date
LEFT JOIN completion_facts g ON g.scope_type='GROUP' AND g.scope_id=k.scope_id
  AND g.user_id=k.user_id AND g.business_date=k.business_date AND g.metric_version=2
ON CONFLICT (scope_type,scope_id,user_id,business_date,metric_version) DO NOTHING;
