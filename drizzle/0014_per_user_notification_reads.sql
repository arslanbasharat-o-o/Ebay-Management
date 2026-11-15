CREATE TABLE IF NOT EXISTS "notification_reads" (
  "notification_id" uuid NOT NULL,
  "user_id" text NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notification_reads_notification_id_notifications_id_fk"
    FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "notification_reads_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "uq_notification_read_user" UNIQUE ("notification_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "idx_notif_read_user" ON "notification_reads" ("user_id", "read_at");

-- Preserve reads recorded before this table existed for directly-addressed notifications.
INSERT INTO "notification_reads" ("notification_id", "user_id", "read_at")
SELECT "id", "user_id", "read_at"
FROM "notifications"
WHERE "user_id" IS NOT NULL AND "read_at" IS NOT NULL
ON CONFLICT ("notification_id", "user_id") DO NOTHING;
