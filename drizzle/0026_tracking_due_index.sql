CREATE INDEX IF NOT EXISTS "idx_rma_tracking_due" ON "rma_records" ("status", "tracking_updated_at");
