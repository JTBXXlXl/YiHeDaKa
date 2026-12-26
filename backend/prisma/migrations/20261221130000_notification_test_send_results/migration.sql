-- Preserve the original result of a diagnostic send; existing rows are deliberately
-- left without delivery evidence and must never be replayed as confirmed SENT.
ALTER TABLE wechat_subscription_receipts
  ALTER COLUMN request_key TYPE varchar(100),
  ADD COLUMN delivery_status varchar(16),
  ADD COLUMN delivery_code varchar(64),
  ADD COLUMN delivery_available_count integer;

ALTER TABLE wechat_subscription_receipts
  ADD CONSTRAINT subscription_receipt_delivery_check CHECK (
    (delivery_status IS NULL AND delivery_code IS NULL AND delivery_available_count IS NULL)
    OR (
      delivery_status IS NOT NULL
      AND delivery_status IN ('SENDING','SENT','RETRY','FAILED','UNKNOWN')
      AND delivery_available_count IS NOT NULL AND delivery_available_count >= 0
      AND (
        (delivery_status='SENT' AND delivery_code IS NULL)
        OR (delivery_status<>'SENT' AND delivery_code IS NOT NULL AND length(delivery_code)>0)
      )
    )
  );
