ALTER TABLE "users" ADD COLUMN "theme_id" VARCHAR(20) NOT NULL DEFAULT 'lavender';
ALTER TABLE "users" ADD CONSTRAINT "users_theme_id_check" CHECK ("theme_id" IN (
  'lavender', 'mint', 'sky', 'apricot', 'rose', 'teal',
  'iris', 'sage', 'coral', 'lemon', 'oat', 'lilac'
));
