ALTER TYPE "public"."shipment_status_enum" ADD VALUE 'PARTIALLY_PICKED' BEFORE 'PACKED';--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"role" text,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"link_url" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipment_sequences" (
	"year" integer PRIMARY KEY NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"last_number" integer GENERATED ALWAYS AS ("last_sequence") STORED,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shipment_sequences_year_range" CHECK ("shipment_sequences"."year" >= 2000 AND "shipment_sequences"."year" <= 2100),
	CONSTRAINT "chk_shipment_sequences_non_negative" CHECK ("shipment_sequences"."last_sequence" >= 0)
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_notif_user_id" ON "notifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_notif_role" ON "notifications" USING btree ("role");--> statement-breakpoint
CREATE INDEX "idx_notif_read_at" ON "notifications" USING btree ("read_at");--> statement-breakpoint
CREATE INDEX "idx_notif_created_at" ON "notifications" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "chk_shp_number_format" CHECK ("outbound_shipments"."shipment_number" ~ '^SHIP-[0-9]{4}-[0-9]{6,}$');