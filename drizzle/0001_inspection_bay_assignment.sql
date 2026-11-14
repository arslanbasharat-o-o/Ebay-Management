ALTER TABLE "rma_records" ADD COLUMN "inspection_location_id" uuid;--> statement-breakpoint
ALTER TABLE "rma_records" ADD CONSTRAINT "rma_records_inspection_location_id_warehouse_locations_id_fk" FOREIGN KEY ("inspection_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_rma_inspection_location_id" ON "rma_records" USING btree ("inspection_location_id");
