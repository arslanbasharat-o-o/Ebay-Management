DO $$ BEGIN
 CREATE TYPE "public"."inbound_stock_shipment_status_enum" AS ENUM('PENDING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inbound_stock_shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_number" text NOT NULL,
	"supplier_name" text NOT NULL,
	"reference_number" text,
	"carrier" "carrier_enum",
	"tracking_number" text,
	"expected_date" timestamp with time zone,
	"status" "inbound_stock_shipment_status_enum" DEFAULT 'PENDING' NOT NULL,
	"notes" text,
	"receiving_notes" text,
	"created_by" text NOT NULL,
	"received_by" text,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_stock_shipments_shipment_number_unique" UNIQUE("shipment_number"),
	CONSTRAINT "chk_inbound_stock_number_format" CHECK ("inbound_stock_shipments"."shipment_number" ~ '^STK-[0-9]{4}-[0-9]{6,}$')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inbound_stock_shipment_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_id" uuid NOT NULL,
	"product_id" uuid,
	"sku" text NOT NULL,
	"title" text NOT NULL,
	"expected_quantity" integer NOT NULL,
	"received_quantity" integer DEFAULT 0 NOT NULL,
	"unit_cost_cents" integer,
	"discrepancy_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_inbound_stock_expected_gt_zero" CHECK ("inbound_stock_shipment_items"."expected_quantity" > 0),
	CONSTRAINT "chk_inbound_stock_received_gte_zero" CHECK ("inbound_stock_shipment_items"."received_quantity" >= 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "inbound_stock_shipments" ADD CONSTRAINT "inbound_stock_shipments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "inbound_stock_shipments" ADD CONSTRAINT "inbound_stock_shipments_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "inbound_stock_shipment_items" ADD CONSTRAINT "inbound_stock_shipment_items_shipment_id_inbound_stock_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."inbound_stock_shipments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "inbound_stock_shipment_items" ADD CONSTRAINT "inbound_stock_shipment_items_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_number" ON "inbound_stock_shipments" USING btree ("shipment_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_status" ON "inbound_stock_shipments" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_tracking" ON "inbound_stock_shipments" USING btree ("tracking_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_created_at" ON "inbound_stock_shipments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_items_shipment" ON "inbound_stock_shipment_items" USING btree ("shipment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_inbound_stock_items_sku" ON "inbound_stock_shipment_items" USING btree ("sku");
