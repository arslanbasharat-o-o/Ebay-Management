import { describe, expect, it } from "vitest";
import { isAllowedAgentTransition, signActionIntent, verifyActionIntent, type AgentActionIntent } from "@/lib/reporting/action-intent";

const secret = "a-test-signing-secret-with-at-least-32-characters";
const intent: AgentActionIntent = {
  userId: "00000000-0000-4000-8000-000000000001",
  rmaId: "00000000-0000-4000-8000-000000000002",
  fromStatus: "DRAFT", toStatus: "ACCEPTED", reason: "Reviewed by operator", expiresAt: 2000,
};

describe("agent return action proposals", () => {
  it("verifies only unexpired, unchanged proposals signed by the server", () => {
    const token = signActionIntent(intent, secret);
    expect(verifyActionIntent(token, secret, 1000)).toEqual(intent);
    expect(verifyActionIntent(token, secret, 2000)).toBeNull();
    expect(verifyActionIntent(token, secret + "other", 1000)).toBeNull();
    expect(verifyActionIntent("x" + token, secret, 1000)).toBeNull();
  });
  it("allows only the two nonphysical forward transitions", () => {
    expect(isAllowedAgentTransition("DRAFT", "ACCEPTED")).toBe(true);
    expect(isAllowedAgentTransition("ACCEPTED", "AWAITING_SHIPMENT")).toBe(true);
    expect(isAllowedAgentTransition("IN_TRANSIT", "RECEIVED")).toBe(false);
    expect(isAllowedAgentTransition("DRAFT", "CANCELLED")).toBe(false);
  });
});
