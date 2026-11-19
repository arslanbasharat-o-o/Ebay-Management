ALTER TABLE "inspection_sessions" ALTER COLUMN "sku_verified" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "sku_verified" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "item_id_verified" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "item_id_verified" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "serial_verified" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ALTER COLUMN "serial_verified" DROP NOT NULL;