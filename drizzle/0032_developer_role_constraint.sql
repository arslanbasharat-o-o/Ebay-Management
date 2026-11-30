ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "ck_users_role";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "ck_users_role" CHECK ("users"."role" in ('DEVELOPER', 'ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY'));--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "ck_users_roles";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "ck_users_roles" CHECK (cardinality("users"."roles") >= 1 AND "users"."roles" <@ ARRAY['DEVELOPER', 'ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY']::text[]);
