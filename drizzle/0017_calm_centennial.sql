CREATE TYPE "public"."rma_intake_path_enum" AS ENUM('WAREHOUSE', 'SUPPLIER', 'DISPOSED');--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "intake_path" "rma_intake_path_enum" DEFAULT 'WAREHOUSE' NOT NULL;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "supplier_name" text;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "supplier_decision" text;--> statement-breakpoint
ALTER TABLE "rma_records" ADD COLUMN "path_notes" text;