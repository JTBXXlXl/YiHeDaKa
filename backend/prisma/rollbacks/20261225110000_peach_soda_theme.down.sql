UPDATE "users" SET "theme_id" = 'lavender' WHERE "theme_id" = 'peach-soda';
ALTER TABLE "users" DROP CONSTRAINT "users_theme_id_check";
ALTER TABLE "users" ADD CONSTRAINT "users_theme_id_check" CHECK ("theme_id" IN (
  'lavender', 'mint', 'sky', 'apricot', 'rose', 'teal',
  'iris', 'sage', 'coral', 'lemon', 'oat', 'lilac', 'grow-together'
));
