ALTER TABLE "notifications"
  ADD COLUMN "category" text NOT NULL DEFAULT 'GENERAL';
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
  "user_id" text PRIMARY KEY NOT NULL,
  "intake" boolean DEFAULT true NOT NULL,
  "discrepancy" boolean DEFAULT true NOT NULL,
  "approvals" boolean DEFAULT true NOT NULL,
  "shipping" boolean DEFAULT true NOT NULL,
  "security" boolean DEFAULT true NOT NULL,
  "in_app_enabled" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notification_preferences_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE
);
