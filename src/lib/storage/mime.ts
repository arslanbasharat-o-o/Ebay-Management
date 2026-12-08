/**
 * Lightweight MIME type helpers for private attachments and shipping labels.
 * Safe for use in both Client Components and Server Components.
 */

export const ALLOWED_LABEL_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedLabelMimeType = (typeof ALLOWED_LABEL_MIME_TYPES)[number];

export const ALLOWED_PHOTO_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedPhotoMimeType = (typeof ALLOWED_PHOTO_MIME_TYPES)[number];

export const ALL_ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedMimeType = (typeof ALL_ALLOWED_MIME_TYPES)[number];

/**
 * Resolves and canonicalizes MIME types for shipping/return labels.
 * Inspects both explicit browser MIME type and file extension, ensuring
 * that JPG, PNG, WebP, and PDF files are mapped to an allowed MIME type.
 */
export function resolveLabelMimeType(
  fileName: string,
  rawMime?: string | null
): AllowedLabelMimeType {
  const mime = (rawMime || "").toLowerCase().trim();
  if (mime === "application/pdf") return "application/pdf";
  if (mime === "image/png") return "image/png";
  if (mime === "image/jpeg" || mime === "image/jpg" || mime === "image/pjpeg") return "image/jpeg";
  if (mime === "image/webp") return "image/webp";

  const ext = (fileName.split(".").pop() || "").toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";

  if (mime.startsWith("image/")) return "image/jpeg";
  return "application/pdf";
}

/**
 * Resolves and canonicalizes MIME types for photo uploads (JPG, PNG, WebP).
 * Returns null when the file type or extension is not a supported image format.
 */
export function resolvePhotoMimeType(
  fileName: string,
  rawMime?: string | null
): AllowedPhotoMimeType | null {
  const mime = (rawMime || "").toLowerCase().trim();
  if (mime === "image/png") return "image/png";
  if (mime === "image/jpeg" || mime === "image/jpg" || mime === "image/pjpeg") return "image/jpeg";
  if (mime === "image/webp") return "image/webp";

  if (!mime || mime === "application/octet-stream") {
    const ext = (fileName.split(".").pop() || "").toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "webp") return "image/webp";
  }

  return null;
}
