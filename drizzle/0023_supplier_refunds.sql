DO $$ BEGIN
 CREATE TYPE "public"."supplier_refund_status_enum" AS ENUM('PENDING', 'APPROVED_FULL', 'APPROVED_PARTIAL', 'REPLACEMENT', 'REJECTED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "public"."supplier_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid,
	"disposition_item_id" uuid,
	"ebay_account_id" uuid,
	"order_id" text NOT NULL,
	"vendor_id" uuid,
	"vendor_name" text NOT NULL,
	"vendor_rma_number" text,
	"carrier" "public"."carrier_enum",
	"tracking_number" text,
	"status" "public"."supplier_refund_status_enum" DEFAULT 'PENDING' NOT NULL,
	"expected_refund_cents" integer DEFAULT 0 NOT NULL,
	"actual_refund_cents" integer,
	"deduction_cents" integer DEFAULT 0 NOT NULL,
	"deduction_reason" text,
	"refund_reference" text,
	"item_title" text,
	"sku" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"notes" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decision_at" timestamp with time zone,
	"refund_received_at" timestamp with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_disposition_item_id_disposition_items_id_fk" FOREIGN KEY ("disposition_item_id") REFERENCES "public"."disposition_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_ebay_account_id_ebay_accounts_id_fk" FOREIGN KEY ("ebay_account_id") REFERENCES "public"."ebay_accounts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_vendor_id_external_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."external_vendors"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
 ALTER TABLE "public"."supplier_refunds" ADD CONSTRAINT "supplier_refunds_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

CREATE INDEX IF NOT EXISTS "idx_supplier_refunds_order_id" ON "public"."supplier_refunds" USING btree ("order_id");
CREATE INDEX IF NOT EXISTS "idx_supplier_refunds_rma_id" ON "public"."supplier_refunds" USING btree ("rma_id");
CREATE INDEX IF NOT EXISTS "idx_supplier_refunds_status" ON "public"."supplier_refunds" USING btree ("status");
CREATE INDEX IF NOT EXISTS "idx_supplier_refunds_vendor_id" ON "public"."supplier_refunds" USING btree ("vendor_id");
CREATE INDEX IF NOT EXISTS "idx_supplier_refunds_created_at" ON "public"."supplier_refunds" USING btree ("created_at");
