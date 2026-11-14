import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { redactSensitiveData } from "./redactor";

export interface AuditLogInput {
  actorId?: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  requestIp?: string;
  userAgent?: string;
}

/**
 * Computes deep differences between old and new values for auditing
 */
function computeDiff(
  oldValues: Record<string, unknown> | null | undefined,
  newValues: Record<string, unknown> | null | undefined
): Record<string, { old: unknown; new: unknown }> | null {
  if (!oldValues && !newValues) return null;
  const oldObj = oldValues ?? {};
  const newObj = newValues ?? {};
  const diff: Record<string, { old: unknown; new: unknown }> = {};

  const allKeys = new Set([...Object.keys(oldObj), ...Object.keys(newObj)]);
  for (const key of allKeys) {
    if (JSON.stringify(oldObj[key]) !== JSON.stringify(newObj[key])) {
      diff[key] = {
        old: oldObj[key] ?? null,
        new: newObj[key] ?? null,
      };
    }
  }

  return Object.keys(diff).length > 0 ? diff : null;
}

/**
 * Transaction-aware, append-only audit logger.
 * Automatically redacts credentials, session secrets, and TOTP codes.
 */
export async function recordAuditLog(
  input: AuditLogInput,
  tx?: Parameters<Parameters<typeof db.transaction>[0]>[0]
): Promise<void> {
  const sanitizedOld = input.oldValues
    ? (redactSensitiveData(input.oldValues) as Record<string, unknown>)
    : null;
  const sanitizedNew = input.newValues
    ? (redactSensitiveData(input.newValues) as Record<string, unknown>)
    : null;
  const sanitizedMeta = input.metadata
    ? (redactSensitiveData(input.metadata) as Record<string, unknown>)
    : null;
  const diff = computeDiff(sanitizedOld, sanitizedNew);

  const payload = {
    actorId: input.actorId ?? "SYSTEM",
    actorEmail: input.actorEmail ?? "system@txparts.internal",
    actorRole: input.actorRole ?? "SYSTEM",
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    oldValues: sanitizedOld,
    newValues: sanitizedNew,
    diff: diff,
    metadata: sanitizedMeta,
    requestIp: input.requestIp ?? "127.0.0.1",
    userAgent: input.userAgent ?? "TXParts-Internal/1.0",
  };

  const client = tx ?? db;
  await client.insert(auditLogs).values(payload);
}
