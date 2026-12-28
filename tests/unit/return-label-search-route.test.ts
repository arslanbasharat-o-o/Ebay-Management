import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { POST } from "@/app/api/rma/label-search/route";

let session: UserSessionContext | null = null;
const scan = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: vi.fn(async () => "token"),
  validateAndTouchSession: vi.fn(async () => session),
}));
vi.mock("@/lib/rma/label-ocr", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rma/label-ocr")>(),
  readLabelIdentifiers: scan,
}));

function request(file: Blob, name: string, headers?: HeadersInit) {
  const form = new FormData();
  form.set("file", file, name);
  return new NextRequest("http://localhost/api/rma/label-search", { method: "POST", body: form, headers });
}

beforeEach(() => {
  session = { userId: "test", email: "test@example.test", role: ROLES.EBAY_STAFF, assignedAccountIds: [], assignedLocationIds: [] };
  scan.mockReset();
  scan.mockResolvedValue(["9400100200300400500601"]);
});

describe("return label scan endpoint", () => {
  it("requires a signed-in user with return access", async () => {
    session = null;
    expect((await POST(request(new Blob(["%PDF-1.7"]), "label.pdf"))).status).toBe(401);
    session = { userId: "test", email: "test@example.test", role: ROLES.LABEL_CREATOR, assignedAccountIds: [], assignedLocationIds: [] };
    expect((await POST(request(new Blob(["%PDF-1.7"]), "label.pdf"))).status).toBe(403);
    expect(scan).not.toHaveBeenCalled();
  });

  it("checks file contents and returns extracted identifiers", async () => {
    const invalid = await POST(request(new Blob(["<svg/>"], { type: "image/png" }), "label.png"));
    expect(invalid.status).toBe(400);
    const response = await POST(request(new Blob(["%PDF-1.7"], { type: "application/pdf" }), "label.pdf"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ identifiers: ["9400100200300400500601"] });
    expect(scan).toHaveBeenCalledWith(expect.any(Uint8Array), "pdf");
  });

  it("rejects cross-site and oversized uploads before scanning", async () => {
    expect((await POST(request(new Blob(["%PDF-1.7"]), "label.pdf", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await POST(request(new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]), "label.pdf"))).status).toBe(413);
    expect(scan).not.toHaveBeenCalled();
  });
});
