/** Identifiers printed on return labels. Search uses the same normalization. */
export const MAX_LABEL_IDENTIFIERS = 20;

export function normalizeLabelIdentifier(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isLabelIdentifier(value: string): boolean {
  const normalized = normalizeLabelIdentifier(value);
  return normalized.length >= 6 && normalized.length <= 40 && /[0-9]/.test(normalized) &&
    /^[A-Za-z0-9 .\t-]+$/.test(value);
}

export function extractLabelIdentifiers(text: string): string[] {
  const found = new Map<string, string>();
  const add = (raw: string) => {
    const value = raw.trim().toUpperCase();
    if (!isLabelIdentifier(value)) return;
    const key = normalizeLabelIdentifier(value);
    if (!found.has(key) && found.size < MAX_LABEL_IDENTIFIERS) found.set(key, value);
    // USPS routing barcodes can prefix the tracking number with 420 and a ZIP.
    if (/^420\d{5}(?:\d{4})?9[2345]\d{18,22}$/.test(key)) {
      const tracking = key.match(/9[2345]\d{18,22}$/)?.[0];
      if (tracking && found.size < MAX_LABEL_IDENTIFIERS) found.set(tracking, tracking);
    }
  };

  const upper = text.toUpperCase().replace(/\r/g, "");
  // Prefer identifiers next to their printed field names.
  for (const match of upper.matchAll(/(?:TRACKING\s*(?:NUMBER|NO\.?|ID|#)?|(?:EBAY\s+)?(?:ORDER|RETURN)\s*(?:NUMBER|NO\.?|ID|#)|RMA\s*(?:NUMBER|NO\.?|ID|#))\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,39})/g)) {
    if (match[1]) add(match[1]);
  }
  for (const pattern of [
    /\bRMA-\d{4}-\d{6,}\b/g,
    /\b\d{2}-\d{5}-\d{5}\b/g,
    /\b1Z(?:[ \t-]*[A-Z0-9]){16}\b/g,
    /\b(?:[A-Z]{2}\d{9}[A-Z]{2}|GM\d{16}|T\d{10})\b/g,
    /\b\d{10,34}\b/g,
    /\b(?:\d{4,6}[ \t-]+){2,7}\d{2,6}\b/g,
  ]) {
    for (const match of upper.matchAll(pattern)) add(match[0]);
  }
  return [...found.values()];
}
