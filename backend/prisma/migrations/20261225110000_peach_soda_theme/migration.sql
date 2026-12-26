-- Add peach-soda preference; existing users and their choices are unchanged.
ALTER TABLE "users" DROP CONSTRAINT "users_theme_id_check";
ALTER TABLE "users" ADD CONSTRAINT "users_theme_id_check" CHECK ("theme_id" IN (
  'lavender', 'mint', 'sky', 'apricot', 'rose', 'teal',
  'iris', 'sage', 'coral', 'lemon', 'oat', 'lilac', 'grow-together', 'peach-soda'
));
