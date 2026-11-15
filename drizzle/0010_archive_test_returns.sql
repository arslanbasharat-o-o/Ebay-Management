ALTER TABLE "rma_records"
  ADD COLUMN "is_archived" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX "idx_rma_archived" ON "rma_records" USING btree ("is_archived");
