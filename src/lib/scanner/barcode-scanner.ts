"use client";

import { useEffect, useRef } from "react";
import { attachWedgeScannerListener, type WedgeScannerOptions } from "@/lib/scanner/barcode";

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
