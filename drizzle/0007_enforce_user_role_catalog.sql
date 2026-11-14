ALTER TABLE "users" ADD CONSTRAINT "ck_users_role" CHECK ("users"."role" in ('ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'VIEW_ONLY'));
