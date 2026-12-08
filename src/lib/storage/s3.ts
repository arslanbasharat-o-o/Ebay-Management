/**
 * Private S3/MinIO storage client.
 *
 * Issues short-lived pre-signed PUT and GET URLs for return labels and
 * inspection or receiving photos, with MIME type and size limits.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";
import { getRequiredEnv } from "@/lib/config/env";

// Allowed MIME types for private uploads
import {
  ALLOWED_LABEL_MIME_TYPES,
  ALLOWED_PHOTO_MIME_TYPES,
  ALL_ALLOWED_MIME_TYPES,
  type AllowedMimeType,
  type AllowedLabelMimeType,
  type AllowedPhotoMimeType,
  resolveLabelMimeType,
  resolvePhotoMimeType,
} from "./mime";

export {
  ALLOWED_LABEL_MIME_TYPES,
  ALLOWED_PHOTO_MIME_TYPES,
  ALL_ALLOWED_MIME_TYPES,
  type AllowedMimeType,
  type AllowedLabelMimeType,
  type AllowedPhotoMimeType,
  resolveLabelMimeType,
  resolvePhotoMimeType,
};

export type StorageBucketType = "labels" | "photos";

export const MAX_LABEL_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PHOTO_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_PRESIGN_EXPIRATION_SECONDS = 15 * 60; // 15 minutes (900 seconds)

export class StorageValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "StorageValidationError";
  }
}

export interface PresignedUploadParams {
  bucketType: StorageBucketType;
  category: "RETURN_LABEL" | "CARRIER_LABEL" | "RECEIVING_PHOTO" | "DEFECT_PHOTO" | "PACKING_PHOTO" | "OTHER";
  fileName: string;
  mimeType: AllowedMimeType | string;
  fileSizeBytes: number;
  entityType: "RMA_RECORD" | "RECEIVING_SESSION" | "INSPECTION_SESSION" | "SHIPMENT_ORDER" | "INVENTORY_ITEM";
  entityId?: string;
  uploaderId: string;
}

export interface PresignedUploadResult {
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
  fileKey: string;
  bucket: string;
  expiresInSeconds: number;
  fileName: string;
  mimeType: string;
}

// Singleton S3 client instance
let s3ClientInstance: S3Client | null = null;
let s3PresignClientInstance: S3Client | null = null;

function createS3Client(endpoint: string): S3Client {
  const accessKeyId = getRequiredEnv("S3_ACCESS_KEY");
  const secretAccessKey = getRequiredEnv("S3_SECRET_KEY");
  const region = getRequiredEnv("S3_REGION");
  const internalEndpoint = process.env.S3_ENDPOINT || endpoint;

  const forcePathStyle =
    process.env.S3_FORCE_PATH_STYLE === "true" ||
    endpoint.includes("minio") ||
    endpoint.includes("localhost") ||
    internalEndpoint.includes("minio") ||
    internalEndpoint.includes("rustfs");

  return new S3Client({
    endpoint,
    region,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    forcePathStyle,
    // Presigned PUT URLs carry no body at signing time; the default checksum
    // would sign an empty payload and the upload would fail with BadDigest.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
}

export function getS3Client(): S3Client {
  if (s3ClientInstance) {
    return s3ClientInstance;
  }

  s3ClientInstance = createS3Client(getRequiredEnv("S3_ENDPOINT"));

  return s3ClientInstance;
}

/**
 * Signs browser-facing URLs against a hostname that the user's browser can
 * resolve. Container-to-container requests continue to use S3_ENDPOINT.
 */
function getS3PresignClient(): S3Client {
  if (s3PresignClientInstance) {
    return s3PresignClientInstance;
  }

  const endpoint = process.env.S3_PUBLIC_ENDPOINT?.trim() || getRequiredEnv("S3_ENDPOINT");
  s3PresignClientInstance = createS3Client(endpoint);
  return s3PresignClientInstance;
}

/**
 * Resolves bucket name based on type and environment configuration.
 */
export function resolveBucketName(bucketType: StorageBucketType): string {
  if (bucketType === "labels") {
    return process.env.S3_BUCKET_LABELS || getRequiredEnv("S3_BUCKET");
  }
  return process.env.S3_BUCKET_PHOTOS || getRequiredEnv("S3_BUCKET");
}

/**
 * Sanitizes a filename to prevent path traversal or special character collisions.
 */
export function sanitizeFileName(name: string): string {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9.\-_]/g, "_")
    .replace(/_{2,}/g, "_");
}

/**
 * Generates an immutable, structured S3 object key.
 * Format: {bucketType}/{entityType}/{entityId}/{year}/{uuid}-{sanitizedName}
 */
export function generateObjectKey(
  bucketType: StorageBucketType,
  entityType: string,
  entityId: string | undefined,
  fileName: string
): string {
  const year = new Date().getUTCFullYear();
  const cleanId = entityId || "draft";
  const cleanName = sanitizeFileName(fileName);
  const uniqueId = randomUUID().slice(0, 8);
  return `${bucketType}/${entityType.toLowerCase()}/${cleanId}/${year}/${uniqueId}-${cleanName}`;
}

let bucketsEnsured = false;

/**
 * Ensures required storage buckets exist in MinIO/RustFS (non-fatal if already present).
 */
export async function ensureBucketsExist(): Promise<void> {
  const client = getS3Client();
  const bucketNames = Array.from(
    new Set([
      resolveBucketName("labels"),
      resolveBucketName("photos"),
      process.env.S3_BUCKET,
    ].filter(Boolean) as string[])
  );

  for (const bucket of bucketNames) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (err: any) {
      if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) {
        try {
          await client.send(new CreateBucketCommand({ Bucket: bucket }));
        } catch (createErr) {
          console.warn(`[Storage] Could not create bucket ${bucket}:`, createErr);
        }
      }
    }
  }
}

/**
 * Generates a pre-signed PUT URL for direct browser-to-S3 upload.
 */
export async function generatePresignedUploadUrl(
  params: PresignedUploadParams
): Promise<PresignedUploadResult> {
  const { bucketType, category, fileName, mimeType, fileSizeBytes, entityType, entityId } = params;

  // 1. Validate MIME Type
  if (!ALL_ALLOWED_MIME_TYPES.includes(mimeType as AllowedMimeType)) {
    throw new StorageValidationError(
      "Use a supported file type. Labels can be PDF, JPG, PNG, or WebP; photos can be JPG, PNG, or WebP."
    );
  }

  // 2. Validate Size Limit
  const maxBytes = bucketType === "labels" ? MAX_LABEL_SIZE_BYTES : MAX_PHOTO_SIZE_BYTES;
  if (fileSizeBytes > maxBytes) {
    throw new StorageValidationError(
      `This file is too large. ${bucketType === "labels" ? "Shipping labels must be 10 MB or less." : "Photos must be 25 MB or less."}`
    );
  }

  if (!bucketsEnsured) {
    await ensureBucketsExist().catch(() => {});
    bucketsEnsured = true;
  }

  const client = getS3PresignClient();
  const bucket = resolveBucketName(bucketType);
  const fileKey = generateObjectKey(bucketType, entityType, entityId, fileName);

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: fileKey,
    ContentType: mimeType,
    ContentLength: fileSizeBytes,
    Metadata: {
      "uploaded-by": params.uploaderId,
      "original-filename": encodeURIComponent(fileName),
      "entity-type": entityType,
      "entity-id": entityId || "unassigned",
      "attachment-category": category,
    },
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: DEFAULT_PRESIGN_EXPIRATION_SECONDS,
  });

  // Note: Metadata (x-amz-meta-*) is signed into the query string parameters by AWS SDK.
  // The browser MUST NOT send unsigned x-amz-meta-* HTTP headers in the PUT request,
  // as S3/RustFS rejects unsigned x-amz-* headers with 403 Forbidden.
  return {
    uploadUrl,
    uploadHeaders: {
      "Content-Type": mimeType,
    },
    fileKey,
    bucket,
    expiresInSeconds: DEFAULT_PRESIGN_EXPIRATION_SECONDS,
    fileName,
    mimeType,
  };
}

/**
 * Confirms an uploaded object was created by the current user for the expected
 * entity before an API route persists a reference to it.
 */
export async function verifyUploadedObject(params: {
  bucketType: StorageBucketType;
  fileKey: string;
  uploaderId: string;
  entityType: PresignedUploadParams["entityType"];
  mimeType: string;
  fileSizeBytes: number;
  fileName: string;
  category: PresignedUploadParams["category"];
  entityId?: string;
}): Promise<boolean> {
  const { bucketType, fileKey, uploaderId, entityType, mimeType, fileSizeBytes, fileName, category, entityId } = params;
  const objectEntityId = entityId || "draft";
  const prefix = `${bucketType}/${entityType.toLowerCase()}/${objectEntityId}/`;
  if (!fileKey.startsWith(prefix) || fileKey.split("/").includes("..")) return false;

  try {
    const result = await getS3Client().send(
      new HeadObjectCommand({ Bucket: resolveBucketName(bucketType), Key: fileKey })
    );

    const rawStored = result.Metadata?.["original-filename"];
    const matchesFilename =
      rawStored === fileName ||
      rawStored === encodeURIComponent(fileName) ||
      (rawStored ? decodeURIComponent(rawStored) === fileName : false);

    return (
      result.Metadata?.["uploaded-by"] === uploaderId &&
      result.Metadata?.["entity-type"] === entityType &&
      result.Metadata?.["entity-id"] === (entityId || "unassigned") &&
      result.Metadata?.["attachment-category"] === category &&
      matchesFilename &&
      result.ContentType === mimeType &&
      result.ContentLength === fileSizeBytes
    );
  } catch {
    return false;
  }
}

/**
 * Generates a short-lived pre-signed GET URL for securely viewing private labels and photos.
 * Ensures ResponseContentDisposition is inline so browsers view images and PDFs instead of forcing download.
 */
export async function generatePresignedViewUrl(
  bucket: string,
  fileKey: string,
  expiresInSeconds = DEFAULT_PRESIGN_EXPIRATION_SECONDS
): Promise<string> {
  const client = getS3PresignClient();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: fileKey,
    ResponseContentDisposition: "inline",
  });

  return await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

export interface StorageObjectPayload {
  stream: ReadableStream;
  contentType: string;
  contentLength: number;
  etag?: string;
}

/**
 * Directly retrieves an object stream from S3 storage for internal streaming and proxying.
 */
export async function getStorageObject(
  bucket: string,
  fileKey: string
): Promise<StorageObjectPayload | null> {
  try {
    const client = getS3Client();
    const result = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: fileKey,
        ResponseContentDisposition: "inline",
      })
    );

    if (!result.Body) return null;

    const stream =
      typeof (result.Body as any).transformToWebStream === "function"
        ? (result.Body as any).transformToWebStream()
        : (result.Body as any);

    return {
      stream,
      contentType: result.ContentType || "application/octet-stream",
      contentLength: result.ContentLength || 0,
      etag: result.ETag,
    };
  } catch (err) {
    console.warn(`[Storage] Could not fetch object ${fileKey} from bucket ${bucket}:`, err);
    return null;
  }
}

/**
 * Deletes an object from S3 storage (e.g. on cancelled upload or purge).
 */
export async function deleteStorageObject(bucket: string, fileKey: string): Promise<void> {
  const client = getS3Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: fileKey,
    })
  );
}
