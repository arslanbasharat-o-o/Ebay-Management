CREATE TABLE "legacy_rma_line_item_metadata" (
	"rma_line_item_id" uuid PRIMARY KEY NOT NULL,
	"category" text,
	"device_model" text,
	"model_number" text,
	"variant" text,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "legacy_rma_line_item_metadata" (
	"rma_line_item_id", "category", "device_model", "model_number", "variant"
)
SELECT "id", "category"::text, "device_model", "model_number", "variant"
FROM "rma_line_items";
--> statement-breakpoint
CREATE TABLE "legacy_inspection_metadata" (
	"inspection_session_id" uuid PRIMARY KEY NOT NULL,
	"category" text,
	"model_verified" boolean,
	"serial_imei_verified" boolean,
	"missing_accessories" jsonb,
	"visible_damage" jsonb,
	"checklist_details" jsonb,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "legacy_inspection_metadata" (
	"inspection_session_id", "category", "model_verified", "serial_imei_verified",
	"missing_accessories", "visible_damage", "checklist_details"
)
SELECT "id", "category"::text, "model_verified", "serial_imei_verified",
	"missing_accessories", "visible_damage", "checklist_details"
FROM "inspection_sessions";
--> statement-breakpoint
CREATE TABLE "legacy_serialized_unit_imeis" (
	"serialized_unit_id" uuid PRIMARY KEY NOT NULL,
	"imei_1" text,
	"imei_2" text,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "legacy_serialized_unit_imeis" ("serialized_unit_id", "imei_1", "imei_2")
SELECT "id", "imei_1", "imei_2"
FROM "serialized_units"
WHERE "imei_1" IS NOT NULL OR "imei_2" IS NOT NULL;
--> statement-breakpoint
DROP INDEX "idx_insp_category";
--> statement-breakpoint
DROP INDEX "idx_ser_imei1";
--> statement-breakpoint
DROP INDEX "idx_ser_imei2";
--> statement-breakpoint
ALTER TABLE "rma_line_items"
	DROP COLUMN "category",
	DROP COLUMN "device_model",
	DROP COLUMN "model_number",
	DROP COLUMN "variant";
--> statement-breakpoint
ALTER TABLE "inspection_sessions"
	DROP COLUMN "category",
	DROP COLUMN "model_verified",
	DROP COLUMN "serial_imei_verified",
	DROP COLUMN "missing_accessories",
	DROP COLUMN "visible_damage",
	DROP COLUMN "checklist_details",
	ADD COLUMN "item_id_verified" boolean DEFAULT false NOT NULL,
	ADD COLUMN "serial_verified" boolean DEFAULT false NOT NULL,
	ADD COLUMN "inspection_details" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "serialized_units"
	DROP COLUMN "imei_1",
	DROP COLUMN "imei_2";
--> statement-breakpoint
DROP TYPE "public"."hardware_category_enum";
