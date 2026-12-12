DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM global_leaderboard_participation LIMIT 1) THEN
    RAISE EXCEPTION 'global leaderboard participation records exist; use forward repair or snapshot restore';
  END IF;
END $$;
DROP TABLE global_leaderboard_participation;
