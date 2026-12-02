import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { formatPageTitle, resolvePageTitle } from "@/lib/ui/page-titles";

describe("Page title mapping", () => {
  it.each([
    ["/", "Operations overview | eBay Management"],
    ["/dashboard", "Operations overview | eBay Management"],
    ["/login", "Sign in | eBay Management"],
    ["/2fa/verify", "Two-step verification | eBay Management"],
    ["/2fa/enroll", "Sign-in security | eBay Management"],
    ["/rma", "Returns | eBay Management"],
    ["/rma/new", "New return | eBay Management"],
    ["/rma/abc-123", "Return details | eBay Management"],
    ["/receiving", "Receive & check | eBay Management"],
    ["/receiving/rec-1", "Check-in details | eBay Management"],
    ["/inspection", "Item checks | eBay Management"],
    ["/inspection/ins-1", "Item check details | eBay Management"],
    ["/disposition", "Processing | eBay Management"],
    ["/disposition/disp-1", "Processing details | eBay Management"],
    ["/shipping", "Shipping | eBay Management"],
    ["/shipping/shp-1", "Shipment details | eBay Management"],
    ["/inventory", "Inventory | eBay Management"],
    ["/inventory/incoming", "Incoming stock | eBay Management"],
    ["/inventory/mark-ids", "Mark item IDs | eBay Management"],
    ["/refunds", "Supplier returns | eBay Management"],
    ["/supplier-returns", "Supplier returns | eBay Management"],
    ["/accounts", "eBay accounts | eBay Management"],
    ["/vendors", "Suppliers | eBay Management"],
    ["/reports", "Reports | eBay Management"],
    ["/logs", "Activity logs | eBay Management"],
    ["/notifications", "Notifications | eBay Management"],
    ["/search", "Search | eBay Management"],
    ["/settings", "Settings | eBay Management"],
  ])("resolves %s to %s", (pathname, expected) => {
    expect(resolvePageTitle(pathname)).toBe(expected);
  });

  it("avoids duplicate app name suffix in formatPageTitle", () => {
    expect(formatPageTitle("eBay Management")).toBe("eBay Management");
    expect(formatPageTitle("Order #123")).toBe("Order #123 | eBay Management");
  });
});

describe("Chrome installable PWA manifest & assets", () => {
  it("provides standalone manifest and real icon files in public/", () => {
    const m = manifest();
    expect(m.name).toBe("eBay Management");
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.icons?.some((icon) => icon.sizes === "192x192" && icon.type === "image/png")).toBe(true);
    expect(m.icons?.some((icon) => icon.sizes === "512x512" && icon.type === "image/png")).toBe(true);

    expect(existsSync(join(process.cwd(), "public/icon.svg"))).toBe(true);
    expect(existsSync(join(process.cwd(), "public/icon-192.png"))).toBe(true);
    expect(existsSync(join(process.cwd(), "public/icon-512.png"))).toBe(true);
    expect(existsSync(join(process.cwd(), "public/apple-touch-icon.png"))).toBe(true);
    expect(existsSync(join(process.cwd(), "public/sw.js"))).toBe(true);
  });
});
