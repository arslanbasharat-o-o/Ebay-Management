ALTER TYPE "movement_type_enum" ADD VALUE IF NOT EXISTS 'MANUAL_RECEIPT';
ALTER TYPE "movement_reference_type_enum" ADD VALUE IF NOT EXISTS 'MANUAL_STOCK_RECEIPT';

ALTER TABLE "inventory_products"
  ADD COLUMN "unit_cost_cents" integer,
  ADD COLUMN "ebay_price_cents" integer;

ALTER TABLE "inventory_products"
  ADD CONSTRAINT "chk_inventory_unit_cost_non_negative"
    CHECK ("unit_cost_cents" IS NULL OR "unit_cost_cents" >= 0),
  ADD CONSTRAINT "chk_inventory_ebay_price_non_negative"
    CHECK ("ebay_price_cents" IS NULL OR "ebay_price_cents" >= 0);

ALTER TABLE "rma_line_items"
  ADD COLUMN "item_price_cents" integer,
  ADD CONSTRAINT "chk_line_item_price_non_negative"
    CHECK ("item_price_cents" IS NULL OR "item_price_cents" >= 0);
