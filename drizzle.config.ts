import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL || "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db",
  },
  verbose: true,
  strict: true,
});
