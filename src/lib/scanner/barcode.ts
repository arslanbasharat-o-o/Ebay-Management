/**
 * Barcode Scanner Utilities & Keyboard-Wedge Parser
 *
 * Implements:
 * - Keyboard-wedge barcode input parser (< 50ms keystroke timing detection)
 * - ASCII control character sanitization (\x00-\x1F, \x7F, STX, ETX, GS, CR, LF, Tab)
 * - 15-digit IMEI Luhn mod-10 check digit calculation and validation
 * - Format validators for SKUs, RMA Numbers, Location barcodes, and Serial numbers
 * - Intelligent barcode classifier automatically routing scanned barcodes
 * - DOM event listener & React hook for hands-free warehouse scanning stations
 */

"use client";

import { useEffect, useRef } from "react";

// ==============================================================================
// 1. TYPES & CLASSIFICATIONS
// ==============================================================================

export type BarcodeType =
  | "RMA_NUMBER"
  | "IMEI"
  | "LOCATION"
  | "SKU"
  | "SERIAL_NUMBER"
  | "UNKNOWN";

export interface ClassifiedBarcode {
  type: BarcodeType;
  rawValue: string;
  cleanedValue: string;
  isValid: boolean;
  validationMessage?: string;
  metadata?: {
    luhnValid?: boolean;
    locationPrefix?: string;
    suggestedRoute?: string;
  };
}

export interface ParsedWedgeBuffer {
  barcode: string;
  terminator: "ENTER" | "TAB" | "NONE";
  hasControlChars: boolean;
  rawLength: number;
}

// ==============================================================================
// 2. SANITIZATION & WEDGE PARSER
// ==============================================================================

/**
 * Strips non-printable ASCII control characters (0x00 to 0x1F, 0x7F)
 * including preamble/postamble sequences (STX \x02, ETX \x03, GS \x1D, CR \r, LF \n, Tab \t)
 * and trims surrounding whitespace.
 */
export function sanitizeBarcodeInput(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[\x00-\x1F\x7F]/g, "")
    .trim();
}

/**
 * Parses raw scanner buffer string, identifies terminator (Enter / Tab),
 * detects presence of control characters, and returns clean barcode.
 */
export function parseWedgeBuffer(rawBuffer: string): ParsedWedgeBuffer {
  if (!rawBuffer) {
    return {
      barcode: "",
      terminator: "NONE",
      hasControlChars: false,
      rawLength: 0,
    };
  }

  const rawLength = rawBuffer.length;
  const hasControlChars = /[\x00-\x1F\x7F]/.test(rawBuffer);

  let terminator: "ENTER" | "TAB" | "NONE" = "NONE";
  if (/\r\n$|\r$|\n$/.test(rawBuffer)) {
    terminator = "ENTER";
  } else if (/\t$/.test(rawBuffer)) {
    terminator = "TAB";
  }

  const barcode = sanitizeBarcodeInput(rawBuffer);

  return {
    barcode,
    terminator,
    hasControlChars,
    rawLength,
  };
}

// ==============================================================================
// 3. LUHN MOD-10 ALGORITHM FOR 15-DIGIT IMEI
// ==============================================================================

/**
 * Calculates the expected 15th Luhn check digit from the first 14 digits of an IMEI (TAC + SNR).
 */
export function calculateLuhnCheckDigit(first14Digits: string): number {
  const clean = first14Digits.replace(/\D/g, "");
  if (clean.length !== 14) {
    throw new Error(
      `First 14 digits required for Luhn calculation, received: ${first14Digits}`
    );
  }

  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let digit = parseInt(clean.charAt(i), 10);
    // Double every second digit (0-indexed odd positions: 1, 3, 5, 7, 9, 11, 13)
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }

  const remainder = sum % 10;
  return remainder === 0 ? 0 : 10 - remainder;
}

/**
 * Validates a 15-digit IMEI against the standard 3GPP TS 23.003 Luhn mod-10 checksum algorithm.
 */
export function validateLuhnChecksum(imei: string): boolean {
  const clean = sanitizeBarcodeInput(imei).replace(/\s+/g, "");

  // Standard IMEI must consist of exactly 15 decimal digits
  if (!/^\d{15}$/.test(clean)) {
    return false;
  }

  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = parseInt(clean.charAt(i), 10);
    // Double alternate digits starting from index 1 (odd indices: 1, 3, 5, 7, 9, 11, 13)
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }

  return sum % 10 === 0;
}

// ==============================================================================
// 4. FORMAT VALIDATORS
// ==============================================================================

/**
 * Validates IMEI format (15 numeric digits) and optional Luhn check digit.
 */
export function isValidImei(
  imei: string,
  options: { requireLuhn?: boolean } = { requireLuhn: true }
): boolean {
  const clean = sanitizeBarcodeInput(imei);
  if (!/^\d{15}$/.test(clean)) {
    return false;
  }
  if (options.requireLuhn) {
    return validateLuhnChecksum(clean);
  }
  return true;
}

/**
 * Validates sequential gapless RMA format (RMA-YYYY-XXXXXX).
 */
export function isValidRmaNumber(rma: string): boolean {
  const clean = sanitizeBarcodeInput(rma).toUpperCase();
  return /^RMA-\d{4}-\d{6,}$/.test(clean);
}

/**
 * Validates inventory SKU format (alphanumeric uppercase with hyphens and dots, 3-50 chars).
 */
export function isValidSku(sku: string): boolean {
  const clean = sanitizeBarcodeInput(sku).toUpperCase();
  return /^[A-Z0-9][A-Z0-9_\-\.]{2,49}$/.test(clean);
}

/**
 * Validates warehouse location barcode format (e.g. LOC-REC-01, BIN-A12, SHELF-B03).
 */
export function isValidLocationBarcode(barcode: string): boolean {
  const clean = sanitizeBarcodeInput(barcode).toUpperCase();
  return /^(LOC|BIN|DOCK|STATION|RACK|SHELF)-[A-Z0-9_\-]+$/.test(clean);
}

/**
 * Validates serialized hardware serial number format (6-40 alphanumeric chars).
 */
export function isValidSerialNumber(serial: string): boolean {
  const clean = sanitizeBarcodeInput(serial).toUpperCase();
  return /^[A-Z0-9_\-\.]{6,40}$/.test(clean);
}

// ==============================================================================
// 5. INTELLIGENT SCANNER CLASSIFIER
// ==============================================================================

/**
 * Inspects a scanned barcode and classifies its business entity type.
 * Enables hands-free warehouse operations where scanning any barcode automatically
 * triggers the correct workflow.
 */
export function classifyBarcode(rawInput: string): ClassifiedBarcode {
  const cleaned = sanitizeBarcodeInput(rawInput);

  if (!cleaned) {
    return {
      type: "UNKNOWN",
      rawValue: rawInput,
      cleanedValue: "",
      isValid: false,
      validationMessage: "Empty barcode string.",
    };
  }

  // 1. RMA Number Check (e.g. RMA-2026-000001)
  if (/^RMA-\d{4}-\d{6,}$/i.test(cleaned)) {
    return {
      type: "RMA_NUMBER",
      rawValue: rawInput,
      cleanedValue: cleaned.toUpperCase(),
      isValid: true,
      metadata: {
        suggestedRoute: `/rma/${cleaned.toUpperCase()}`,
      },
    };
  }

  // 2. IMEI Check (15 digits)
  if (/^\d{15}$/.test(cleaned)) {
    const luhnValid = validateLuhnChecksum(cleaned);
    return {
      type: "IMEI",
      rawValue: rawInput,
      cleanedValue: cleaned,
      isValid: luhnValid,
      validationMessage: luhnValid
        ? undefined
        : "Invalid IMEI check digit (failed Luhn mod-10 checksum).",
      metadata: {
        luhnValid,
      },
    };
  }

  // 3. Location Barcode Check (LOC-, BIN-, DOCK-, STATION-)
  if (/^(LOC|BIN|DOCK|STATION|RACK|SHELF)-[A-Z0-9_\-]+$/i.test(cleaned)) {
    const prefix = cleaned.split("-")[0]?.toUpperCase() ?? "";
    return {
      type: "LOCATION",
      rawValue: rawInput,
      cleanedValue: cleaned.toUpperCase(),
      isValid: true,
      metadata: {
        locationPrefix: prefix,
      },
    };
  }

  // 4. SKU Check (standard hardware part pattern: e.g. IP14P-OLED-BLK, SAM-S23-BAT)
  if (/^[A-Z0-9]{2,12}-[A-Z0-9]{2,12}(-[A-Z0-9]{2,12})?$/i.test(cleaned)) {
    return {
      type: "SKU",
      rawValue: rawInput,
      cleanedValue: cleaned.toUpperCase(),
      isValid: true,
    };
  }

  // 5. Serial Number Check (general alphanumeric 6-35 characters)
  if (/^[A-Z0-9]{6,35}$/i.test(cleaned)) {
    return {
      type: "SERIAL_NUMBER",
      rawValue: rawInput,
      cleanedValue: cleaned.toUpperCase(),
      isValid: true,
    };
  }

  // 6. Unknown / Unclassified
  return {
    type: "UNKNOWN",
    rawValue: rawInput,
    cleanedValue: cleaned,
    isValid: false,
    validationMessage: "Barcode does not match any recognized TX Parts pattern.",
  };
}

// ==============================================================================
// 6. KEYBOARD-WEDGE EVENT LISTENER & REACT HOOK
// ==============================================================================

export interface WedgeScannerOptions {
  onScan: (scanned: ClassifiedBarcode) => void;
  maxInterKeyMs?: number; // Maximum ms between keystrokes (default: 50ms)
  minBarcodeLength?: number; // Minimum barcode character length (default: 3)
  preventDefaultOnTerminator?: boolean; // Prevent form submit on Enter (default: true)
}

/**
 * Attaches a high-speed keyboard wedge listener to window or DOM container.
 * Distinguishes rapid scanner keystrokes (< 50ms interval) from human typing (100-300ms).
 */
export function attachWedgeScannerListener(
  target: Window | HTMLElement,
  options: WedgeScannerOptions
): () => void {
  const {
    onScan,
    maxInterKeyMs = 50,
    minBarcodeLength = 3,
    preventDefaultOnTerminator = true,
  } = options;

  let buffer = "";
  let lastKeyTime = 0;

  const handleKeyDown = (event: Event) => {
    const keyEvent = event as KeyboardEvent;
    const now = Date.now();
    const elapsed = now - lastKeyTime;

    // Reset buffer if elapsed time exceeds threshold (human typing or paused scan)
    if (elapsed > maxInterKeyMs && buffer.length > 0) {
      buffer = "";
    }
    lastKeyTime = now;

    // Handle scan terminators: Enter or Tab
    if (keyEvent.key === "Enter" || keyEvent.key === "Tab") {
      if (buffer.length >= minBarcodeLength) {
        if (preventDefaultOnTerminator) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
        }
        const classified = classifyBarcode(buffer);
        onScan(classified);
        buffer = "";
        return;
      }
      buffer = "";
      return;
    }

    // Accumulate printable characters (single-character keys)
    if (keyEvent.key && keyEvent.key.length === 1) {
      buffer += keyEvent.key;
    }
  };

  target.addEventListener("keydown", handleKeyDown, true);

  return () => {
    target.removeEventListener("keydown", handleKeyDown, true);
  };
}

/**
 * React Hook for USB keyboard-wedge barcode scanning in warehouse stations.
 */
export function useBarcodeScanner(options: WedgeScannerOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const cleanup = attachWedgeScannerListener(window, {
      ...optionsRef.current,
      onScan: (scanned) => optionsRef.current.onScan(scanned),
    });
    return cleanup;
  }, []);
}
