ALTER TYPE "public"."shipment_status_enum" ADD VALUE IF NOT EXISTS 'AWAITING_LABEL' BEFORE 'PACKED';--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "package_weight" text;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "package_weight_unit" text DEFAULT 'lbs';--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "dimensions" jsonb;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "label_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "label_uploaded_by" text;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN IF NOT EXISTS "label_uploaded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "roles" text[] DEFAULT ARRAY['VIEW_ONLY']::text[] NOT NULL;--> statement-breakpoint
UPDATE "users" SET "roles" = ARRAY["role"]::text[];--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "ck_users_role";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "ck_users_role" CHECK ("users"."role" in ('ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY'));--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "ck_users_roles";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "ck_users_roles" CHECK (cardinality("users"."roles") >= 1 AND "users"."roles" <@ ARRAY['ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY']::text[]);--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'outbound_shipments_label_uploaded_by_users_id_fk'
  ) THEN
    ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_label_uploaded_by_users_id_fk" FOREIGN KEY ("label_uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
