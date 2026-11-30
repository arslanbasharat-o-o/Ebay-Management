ALTER TABLE "inventory_listings"
  ADD COLUMN IF NOT EXISTS "item_id_marking_pending" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "inventory_listings"
  ADD COLUMN IF NOT EXISTS "item_id_marked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "inventory_listings"
  ADD COLUMN IF NOT EXISTS "item_id_marked_by" text;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "inventory_listings" ADD CONSTRAINT "inventory_listings_item_id_marked_by_users_id_fk"
 FOREIGN KEY ("item_id_marked_by") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_listing_item_marking_pending"
  ON "inventory_listings" USING btree ("item_id_marking_pending");
