CREATE TABLE "report_access_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "token_hint" text NOT NULL,
  "owner_session_version" integer NOT NULL,
  "report_ids" text[] NOT NULL,
  "allow_analytics" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "idx_report_access_keys_user_id" ON "report_access_keys" ("user_id");
