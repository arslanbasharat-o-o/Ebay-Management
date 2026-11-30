ALTER TYPE "public"."shipment_status_enum" ADD VALUE IF NOT EXISTS 'DELIVERED' AFTER 'DISPATCHED';
--> statement-breakpoint
ALTER TABLE "outbound_shipments"
  ADD COLUMN IF NOT EXISTS "tracking_status" text,
  ADD COLUMN IF NOT EXISTS "tracking_status_detail" text,
  ADD COLUMN IF NOT EXISTS "tracking_event_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "tracking_updated_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "tracking_registered_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "tracking_registration_error" text,
  ADD COLUMN IF NOT EXISTS "delivered_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shipment_tracking_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "shipment_id" uuid NOT NULL REFERENCES "public"."outbound_shipments"("id") ON DELETE cascade,
  "provider" text DEFAULT 'INTERNAL' NOT NULL,
  "provider_event_key" text NOT NULL UNIQUE,
  "carrier" text,
  "status" text NOT NULL,
  "sub_status" text,
  "description" text,
  "location" text,
  "event_at" timestamp with time zone,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "raw_payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shp_tracking_event_shipment" ON "shipment_tracking_events" USING btree ("shipment_id", "event_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_shp_tracking_event_received" ON "shipment_tracking_events" USING btree ("received_at");
