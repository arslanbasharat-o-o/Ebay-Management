CREATE TYPE "public"."shipment_purpose_enum" AS ENUM('ORDER', 'SUPPLIER_RETURN');--> statement-breakpoint
CREATE TABLE "rma_tracking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid NOT NULL,
	"provider" text DEFAULT '17TRACK' NOT NULL,
	"provider_event_key" text NOT NULL,
	"carrier" text,
	"status" text NOT NULL,
	"sub_status" text,
	"description" text,
	"location" text,
	"event_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw_payload" jsonb NOT NULL,
	CONSTRAINT "rma_tracking_events_provider_event_key_unique" UNIQUE("provider_event_key")
);--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "recommended_disposition" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "outbound_shipment_items" ADD COLUMN "source_disposition_item_id" uuid;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN "purpose" "shipment_purpose_enum" DEFAULT 'ORDER' NOT NULL;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN "rma_id" uuid;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD COLUMN "disposition_approval_id" uuid;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_status" text;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_status_detail" text;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_event_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_registered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "tracking_registration_error" text;--> statement-breakpoint
ALTER TABLE "rma_tracking_events" ADD CONSTRAINT "rma_tracking_events_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipment_items" ADD CONSTRAINT "outbound_shipment_items_source_disposition_item_id_disposition_items_id_fk" FOREIGN KEY ("source_disposition_item_id") REFERENCES "public"."disposition_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_vendor_id_external_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."external_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_disposition_approval_id_disposition_approvals_id_fk" FOREIGN KEY ("disposition_approval_id") REFERENCES "public"."disposition_approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_rma_tracking_event_rma" ON "rma_tracking_events" USING btree ("rma_id", "event_at");--> statement-breakpoint
CREATE INDEX "idx_rma_tracking_event_received" ON "rma_tracking_events" USING btree ("received_at");
