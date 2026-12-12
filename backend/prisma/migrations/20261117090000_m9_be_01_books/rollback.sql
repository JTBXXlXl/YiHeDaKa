DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM books) OR EXISTS (SELECT 1 FROM group_books)
    OR EXISTS (SELECT 1 FROM activity_book_bindings) THEN
    RAISE EXCEPTION 'M9-BE-01 rollback requires empty book tables; use backup and forward repair for production data';
  END IF;
END $$;
DROP TABLE IF EXISTS "activity_book_bindings";
DROP TABLE IF EXISTS "group_books";
DROP TABLE IF EXISTS "books";
DROP TYPE IF EXISTS "BookStatus";
DROP TYPE IF EXISTS "BookSource";
