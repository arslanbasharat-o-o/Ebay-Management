import { z } from "zod";

/**
 * Postgres accepts any 8-4-4-4-12 hex UUID, while Zod's `.uuid()` also enforces
 * RFC version bits. Warehouse location ids seeded as `b0000001-…` are valid in
 * the database but fail `.uuid()`, so ids of stored rows use this instead.
 */
export const databaseId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Invalid id.");
