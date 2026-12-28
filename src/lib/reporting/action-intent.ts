import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const agentTargetStatus = z.enum(["ACCEPTED", "AWAITING_SHIPMENT"]);
const intentSchema = z.object({
  userId: z.string().uuid(),
  rmaId: z.string().uuid(),
  fromStatus: z.enum(["DRAFT", "ACCEPTED"]),
  toStatus: agentTargetStatus,
  reason: z.string().trim().min(1).max(255),
  expiresAt: z.number().int().positive(),
});

export type AgentActionIntent = z.infer<typeof intentSchema>;

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest();
}

export function signActionIntent(intent: AgentActionIntent, secret: string) {
  const payload = Buffer.from(JSON.stringify(intentSchema.parse(intent))).toString("base64url");
  return payload + "." + signature(payload, secret).toString("base64url");
}

export function verifyActionIntent(token: string, secret: string, now = Date.now()): AgentActionIntent | null {
  if (token.length > 2048) return null;
  const parts = token.split(".");
  const [payload, encodedSignature] = parts;
  if (parts.length !== 2 || !payload || !encodedSignature || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(encodedSignature)) return null;
  const actual = Buffer.from(encodedSignature, "base64url");
  const expected = signature(payload, secret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = intentSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    return parsed.success && parsed.data.expiresAt > now ? parsed.data : null;
  } catch {
    return null;
  }
}

export function isAllowedAgentTransition(from: string, to: string) {
  return (from === "DRAFT" && to === "ACCEPTED") ||
    (from === "ACCEPTED" && to === "AWAITING_SHIPMENT");
}
