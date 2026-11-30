import { TrackingError } from "./seventeen-track";

export type CarrierCode = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export function normalizeTrackingNumber(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s.-]/g, "").trim().toUpperCase();
}

/**
 * Recognizes carrier based on barcode / tracking number standards.
 */
export function detectCarrier(trackingNumber: string, explicitCarrier?: CarrierCode | string | null): CarrierCode {
  if (explicitCarrier) {
    const norm = explicitCarrier.trim().toUpperCase();
    if (norm === "OTHER") return "OTHER";
    if (norm.includes("USPS") || norm.includes("POSTAL")) return "USPS";
    if (norm.includes("UPS") || norm.includes("UNITED PARCEL")) return "UPS";
    if (norm.includes("FEDEX")) return "FEDEX";
    if (norm.includes("DHL")) return "DHL";
  }

  const num = normalizeTrackingNumber(trackingNumber);
  if (/^1Z[0-9A-Z]{16}$/i.test(num) || /^T\d{10}$/i.test(num)) {
    return "UPS";
  }
  if (/^(9[2-5]\d{20}|\d{20}|\d{22}|[A-Z]{2}\d{9}[A-Z]{2})$/i.test(num)) {
    return "USPS";
  }
  if (/^(\d{12}|\d{15}|96\d{20})$/i.test(num)) {
    return "FEDEX";
  }
  if (/^(\d{10}|GM\d{16})$/i.test(num)) {
    return "DHL";
  }
  return "OTHER";
}

/**
 * Validates tracking number format and catches obvious carrier mismatches
 * before dispatch, label updates, or 17TRACK queries.
 */
export function validateCarrierTrackingNumber(
  trackingNumber: string | null | undefined,
  explicitCarrier?: CarrierCode | string | null
): string {
  const raw = (trackingNumber ?? "").trim();
  if (!raw) {
    throw new TrackingError("Enter the tracking number.", 400);
  }
  if (/[^A-Za-z0-9\s.-]/.test(raw)) {
    throw new TrackingError(
      "You entered a wrong tracking number. Use only letters and numbers.",
      400
    );
  }
  const number = normalizeTrackingNumber(raw);
  if (!/^[A-Z0-9]{8,40}$/.test(number) || !/\d/.test(number)) {
    throw new TrackingError(
      "You entered a wrong tracking number. Check the tracking digits and try again.",
      400
    );
  }
  if (explicitCarrier && explicitCarrier !== "OTHER") {
    const chosen = detectCarrier(number, explicitCarrier);
    const inferred = detectCarrier(number);
    if (inferred !== "OTHER" && inferred !== chosen) {
      throw new TrackingError(
        `You entered a ${inferred} tracking number, which doesn't match ${chosen}. Check the tracking number or delivery company.`,
        400
      );
    }
  }
  return number;
}
