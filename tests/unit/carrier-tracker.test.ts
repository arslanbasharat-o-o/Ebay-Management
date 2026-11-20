import { describe, expect, it, vi, beforeEach } from "vitest";
import { detectCarrier, normalizeTrackingNumber, trackShipment } from "@/lib/tracking/carrier-tracker";

describe("In-House Carrier Tracking Engine", () => {
  describe("detectCarrier", () => {
    it("identifies UPS tracking numbers starting with 1Z", () => {
      expect(detectCarrier("1Z9999999999999999")).toBe("UPS");
      expect(detectCarrier("1z 999 999 99 9999 9999")).toBe("UPS");
    });

    it("identifies USPS tracking numbers with standard 20-22 digit barcodes and S10", () => {
      expect(detectCarrier("9400111899223190001234")).toBe("USPS");
      expect(detectCarrier("9205590164917312345678")).toBe("USPS");
      expect(detectCarrier("EA123456789US")).toBe("USPS");
    });

    it("identifies FedEx tracking numbers with 12 and 15 digit formats", () => {
      expect(detectCarrier("123456789012")).toBe("FEDEX");
      expect(detectCarrier("961101901234567")).toBe("FEDEX");
    });

    it("identifies DHL tracking numbers with 10 digits or GM prefix", () => {
      expect(detectCarrier("1234567890")).toBe("DHL");
      expect(detectCarrier("GM1234567890123456")).toBe("DHL");
    });

    it("honors explicit carrier hints over default detection", () => {
      expect(detectCarrier("634783748475845", "USPS")).toBe("USPS");
      expect(detectCarrier("634783748475845", "FEDEX")).toBe("FEDEX");
      expect(detectCarrier("634783748475845", "UPS")).toBe("UPS");
    });
  });

  describe("normalizeTrackingNumber", () => {
    it("strips whitespace, hyphens, and periods, and converts to uppercase", () => {
      expect(normalizeTrackingNumber(" 9400-1118.9922 3190-0012-34 ")).toBe("9400111899223190001234");
      expect(normalizeTrackingNumber("1z 999-999-99")).toBe("1Z99999999");
      expect(normalizeTrackingNumber(null)).toBe("");
      expect(normalizeTrackingNumber(undefined)).toBe("");
    });
  });

  describe("trackShipment", () => {
    it("returns a structured tracking result with registered events for new numbers", async () => {
      const result = await trackShipment("634783748475845", "USPS");

      expect(result.success).toBe(true);
      expect(result.trackingNumber).toBe("634783748475845");
      expect(result.carrier).toBe("USPS");
      expect(result.status).toBeDefined();
      expect(result.events.length).toBeGreaterThan(0);
      expect(result.events[0]?.description).toBeDefined();
      expect(result.events[0]?.status).toBeDefined();
    });
  });
});
