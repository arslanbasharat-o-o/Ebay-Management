CREATE TABLE IF NOT EXISTS "inventory_listings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "inventory_product_id" uuid NOT NULL,
  "ebay_account_id" uuid NOT NULL,
  "ebay_item_id" text,
  "listed_price_cents" integer,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_inventory_listing_price_non_negative"
    CHECK ("listed_price_cents" IS NULL OR "listed_price_cents" >= 0)
);

ALTER TABLE "inventory_listings"
  ADD CONSTRAINT "inventory_listings_inventory_product_id_inventory_products_id_fk"
    FOREIGN KEY ("inventory_product_id") REFERENCES "inventory_products"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  ADD CONSTRAINT "inventory_listings_ebay_account_id_ebay_accounts_id_fk"
    FOREIGN KEY ("ebay_account_id") REFERENCES "ebay_accounts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "inventory_listings_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_inventory_listing_product_account"
  ON "inventory_listings" ("inventory_product_id", "ebay_account_id");
CREATE INDEX IF NOT EXISTS "idx_listing_product" ON "inventory_listings" ("inventory_product_id");
CREATE INDEX IF NOT EXISTS "idx_listing_account" ON "inventory_listings" ("ebay_account_id");
CREATE INDEX IF NOT EXISTS "idx_listing_ebay_item" ON "inventory_listings" ("ebay_item_id");

ALTER TABLE "rma_line_items" ADD COLUMN IF NOT EXISTS "inventory_product_id" uuid;

ALTER TABLE "rma_line_items"
  ADD CONSTRAINT "rma_line_items_inventory_product_id_inventory_products_id_fk"
    FOREIGN KEY ("inventory_product_id") REFERENCES "inventory_products"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

CREATE INDEX IF NOT EXISTS "idx_rma_line_inventory_product" ON "rma_line_items" ("inventory_product_id");