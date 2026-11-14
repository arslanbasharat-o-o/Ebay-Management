/**
 * Private S3 / MinIO Object Storage Service Client
 *
 * Implements F23: Private pre-signed PUT and GET URL generation for return labels
 * and inspection/receiving photos with short-lived expiration and MIME type restrictions.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";

// Allowed MIME types for private uploads
export const ALLOWED_LABEL_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_PHOTO_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALL_ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedMimeType = (typeof ALL_ALLOWED_MIME_TYPES)[number];

export type StorageBucketType = "labels" | "photos";

export const MAX_LABEL_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PHOTO_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_PRESIGN_EXPIRATION_SECONDS = 15 * 60; // 15 minutes (900 seconds)

export interface PresignedUploadParams {
  bucketType: StorageBucketType;
  fileName: string;
  mimeType: AllowedMimeType | string;
  fileSizeBytes: number;
  entityType: "RMA_RECORD" | "RECEIVING_SESSION" | "INSPECTION_SESSION" | "SHIPMENT_ORDER";
  entityId?: string;
  uploaderId: string;
}

export interface PresignedUploadResult {
  uploadUrl: string;
  fileKey: string;
  bucket: string;
  expiresInSeconds: number;
  fileName: string;
  mimeType: string;
}

// Singleton S3 client instance
let s3ClientInstance: S3Client | null = null;

export function getS3Client(): S3Client {
  if (s3ClientInstance) {
    return s3ClientInstance;
  }

  const endpoint = process.env.S3_ENDPOINT || "http://localhost:9000";
  const accessKeyId = process.env.S3_ACCESS_KEY || "minio_admin_user";
  const secretAccessKey = process.env.S3_SECRET_KEY || "minio_admin_super_secret_key";
  const region = process.env.S3_REGION || "us-east-1";

  // When connecting to MinIO or local endpoint, forcePathStyle must be true
  const isCustomEndpoint = !!process.env.S3_ENDPOINT || endpoint.includes("minio") || endpoint.includes("localhost");

  s3ClientInstance = new S3Client({
    endpoint,
    region,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    forcePathStyle: isCustomEndpoint,
  });

  return s3ClientInstance;
}

/**
 * Resolves bucket name based on type and environment configuration.
 */
export function resolveBucketName(bucketType: StorageBucketType): string {
  if (bucketType === "labels") {
    return process.env.S3_BUCKET_LABELS || "txparts-labels";
  }
  return process.env.S3_BUCKET_PHOTOS || "txparts-photos";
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

/**
 * Ensures required storage buckets exist in MinIO (non-fatal if already present).
 */
export async function ensureBucketsExist(): Promise<void> {
  const client = getS3Client();
  const buckets = [resolveBucketName("labels"), resolveBucketName("photos")];

  for (const bucket of buckets) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (err: any) {
      if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) {
        try {
          await client.send(new CreateBucketCommand({ Bucket: bucket }));
          console.log(`[Storage] Created S3 bucket: ${bucket}`);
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
  const { bucketType, fileName, mimeType, fileSizeBytes, entityType, entityId } = params;

  // 1. Validate MIME Type
  if (!ALL_ALLOWED_MIME_TYPES.includes(mimeType as AllowedMimeType)) {
    throw new Error(
      `Invalid MIME type: "${mimeType}". Allowed types: ${ALL_ALLOWED_MIME_TYPES.join(", ")}`
    );
  }

  // 2. Validate Size Limit
  const maxBytes = bucketType === "labels" ? MAX_LABEL_SIZE_BYTES : MAX_PHOTO_SIZE_BYTES;
  if (fileSizeBytes > maxBytes) {
    throw new Error(
      `File size (${(fileSizeBytes / 1024 / 1024).toFixed(1)}MB) exceeds maximum limit of ${(
        maxBytes / 1024 / 1024
      )}MB.`
    );
  }

  const client = getS3Client();
  const bucket = resolveBucketName(bucketType);
  const fileKey = generateObjectKey(bucketType, entityType, entityId, fileName);

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: fileKey,
    ContentType: mimeType,
    Metadata: {
      "uploaded-by": params.uploaderId,
      "original-filename": encodeURIComponent(fileName),
      "entity-type": entityType,
      "entity-id": entityId || "unassigned",
    },
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: DEFAULT_PRESIGN_EXPIRATION_SECONDS,
  });

  return {
    uploadUrl,
    fileKey,
    bucket,
    expiresInSeconds: DEFAULT_PRESIGN_EXPIRATION_SECONDS,
    fileName,
    mimeType,
  };
}

/**
 * Generates a short-lived pre-signed GET URL for securely viewing private labels and photos.
 */
export async function generatePresignedViewUrl(
  bucket: string,
  fileKey: string,
  expiresInSeconds = DEFAULT_PRESIGN_EXPIRATION_SECONDS
): Promise<string> {
  const client = getS3Client();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: fileKey,
  });

  return await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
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
