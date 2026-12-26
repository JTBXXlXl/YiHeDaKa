-- Isolated/approved rollback only. This discards delivery evidence. Old application
-- code would again falsely replay any diagnostic receipt as SENT.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM wechat_subscription_receipts WHERE length(request_key)>80) THEN
    RAISE EXCEPTION 'Cannot shrink request_key: keys longer than 80 exist; do not truncate them';
  END IF;
END $$;
ALTER TABLE wechat_subscription_receipts
  DROP CONSTRAINT subscription_receipt_delivery_check,
  DROP COLUMN delivery_status,
  DROP COLUMN delivery_code,
  DROP COLUMN delivery_available_count,
  ALTER COLUMN request_key TYPE varchar(80);
COMMIT;
