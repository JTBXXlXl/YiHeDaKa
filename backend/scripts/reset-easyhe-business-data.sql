-- User authorized: reset ALL EasyHe business data in database easyhe.
-- Run with all API/Worker writers stopped, after a verified pg_dump backup.
-- Keeps schema, constraints, indexes and _prisma_migrations. No CASCADE.
-- Allowlist from Prisma models + repository migration definitions (88 known tables).
-- External storage and Redis are not modified. One new reset audit remains.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = pg_catalog, public;

DO $reset$
DECLARE
  allowed_tables text[] := ARRAY[
    'activities',
    'activity_book_bindings',
    'activity_members',
    'activity_reminder_settings',
    'activity_rule_versions',
    'activity_rules',
    'activity_templates',
    'admin_accounts',
    'admin_sessions',
    'audit_logs',
    'auth_sessions',
    'books',
    'checkin_comments',
    'checkin_likes',
    'checkin_operations',
    'checkin_reviews',
    'checkin_sessions',
    'checkin_status_audits',
    'checkin_submission_versions',
    'checkin_submissions',
    'completion_facts',
    'completion_leaderboard_daily',
    'content_reports',
    'export_jobs',
    'feedback_attachments',
    'feedback_messages',
    'feedback_tickets',
    'file_deletion_jobs',
    'files',
    'global_leaderboard_participation',
    'group_applications',
    'group_books',
    'group_completion_rule_versions',
    'group_completion_rules',
    'group_management_logs',
    'group_member_capability_grants',
    'group_member_categories',
    'group_member_category_assignments',
    'group_members',
    'groups',
    'help_articles',
    'help_categories',
    'inbox_messages',
    'invite_channels',
    'invite_claims',
    'invite_events',
    'invites',
    'makeup_records',
    'makeup_requests',
    'makeup_rules',
    'notification_attempts',
    'notification_intents',
    'nudge_batches',
    'nudge_deliveries',
    'onboarding_guide_states',
    'outbox_events',
    'phone_binding_audit_logs',
    'plan_rule_versions',
    'plan_task_changes',
    'plans',
    'platform_user_roles',
    'processed_events',
    'reminder_rules',
    'reset_',
    'signin_records',
    'statistics_calibration_runs',
    'submission_files',
    'submission_locations',
    'summary_presets',
    'template_categories',
    'upload_sessions',
    'upload_stream_leases',
    'user_activity_daily_stats',
    'user_activity_monthly_stats',
    'user_activity_yearly_stats',
    'user_global_stats',
    'user_group_monthly_stats',
    'user_group_weekly_stats',
    'user_monthly_reading_stats',
    'user_phone_bindings',
    'user_reminder_preferences',
    'user_weekly_reading_stats',
    'users',
    'video_processing_jobs',
    'wechat_login_codes',
    'wechat_phone_codes',
    'wechat_subscription_grants',
    'wechat_subscription_receipts'
  ];
  targets text;
  unknown_tables text;
  record_count bigint;
  table_row record;
  migration_before text;
  migration_after text;
  operation_id uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'easyhe' THEN
    RAISE EXCEPTION 'Refusing reset: expected database easyhe, connected to %', current_database();
  END IF;
  IF to_regclass('public._prisma_migrations') IS NULL OR to_regclass('public.users') IS NULL
     OR to_regclass('public.audit_logs') IS NULL THEN
    RAISE EXCEPTION 'Refusing reset: expected EasyHe public schema and migration history';
  END IF;

  SELECT string_agg(quote_ident(tablename), ', ' ORDER BY tablename)
  INTO unknown_tables FROM pg_tables
  WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    AND NOT (tablename = ANY(allowed_tables));
  IF unknown_tables IS NOT NULL THEN
    RAISE EXCEPTION 'Refusing reset: unrecognized public tables: %', unknown_tables;
  END IF;

  LOCK TABLE public._prisma_migrations IN SHARE MODE;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id)::text, '[]')
  INTO migration_before FROM public._prisma_migrations m;

  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ' ORDER BY tablename)
  INTO targets FROM pg_tables
  WHERE schemaname = 'public' AND tablename = ANY(allowed_tables);
  IF targets IS NULL THEN RAISE EXCEPTION 'Refusing reset: no application tables'; END IF;

  EXECUTE 'TRUNCATE TABLE ' || targets || ' RESTART IDENTITY';

  FOR table_row IN SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename = ANY(allowed_tables)
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', table_row.tablename) INTO record_count;
    IF record_count <> 0 THEN RAISE EXCEPTION 'Reset verification failed: table % is not empty', table_row.tablename; END IF;
  END LOOP;

  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id)::text, '[]')
  INTO migration_after FROM public._prisma_migrations m;
  IF migration_before IS DISTINCT FROM migration_after THEN
    RAISE EXCEPTION 'Reset verification failed: migration history changed';
  END IF;

  INSERT INTO public.audit_logs (id, action, target_type, target_id, request_id, metadata)
  VALUES (operation_id, 'BUSINESS_DATABASE_RESET', 'DatabaseReset', operation_id,
    'reset_' || operation_id::text,
    jsonb_build_object('database', current_database(), 'applicationTableLimit', cardinality(allowed_tables), 'oldFileAccess', 'discarded'));
  RAISE NOTICE 'EASYHE_BUSINESS_RESET_OK; migration history preserved; one new reset audit remains';
END
$reset$;
COMMIT;
