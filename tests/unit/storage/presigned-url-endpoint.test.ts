import { afterEach, describe, expect, it, vi } from "vitest";

describe("browser-facing S3 presigned URLs", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("uses the public storage endpoint for both uploads and private views", async () => {
    vi.stubEnv("S3_ENDPOINT", "http://minio:9000");
    vi.stubEnv("S3_PUBLIC_ENDPOINT", "https://storage.example.test");
    vi.stubEnv("S3_ACCESS_KEY", "test-access-key");
    vi.stubEnv("S3_SECRET_KEY", "test-secret-key");
    vi.stubEnv("S3_BUCKET", "rma-files");
    vi.stubEnv("S3_BUCKET_LABELS", "rma-labels");
    vi.stubEnv("S3_REGION", "us-east-1");

    const { generatePresignedUploadUrl, generatePresignedViewUrl } = await import(
      "@/lib/storage/s3"
    );

    const upload = await generatePresignedUploadUrl({
      bucketType: "labels",
      category: "RETURN_LABEL",
      fileName: "return-label.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1024,
      entityType: "RMA_RECORD",
      entityId: "c0000000-0000-4000-8000-000000000001",
      uploaderId: "test-user",
    });
    const viewUrl = await generatePresignedViewUrl("rma-labels", upload.fileKey);

    expect(new URL(upload.uploadUrl).origin).toBe("https://storage.example.test");
    expect(new URL(upload.uploadUrl).pathname).toMatch(/^\/rma-labels\//);
    expect(upload.uploadHeaders).toEqual({ "Content-Type": "application/pdf" });
    expect(upload.uploadHeaders).not.toHaveProperty("x-amz-meta-uploaded-by");
    expect(new URL(viewUrl).origin).toBe("https://storage.example.test");
    expect(new URL(viewUrl).pathname).toMatch(/^\/rma-labels\//);
    expect(new URL(viewUrl).searchParams.get("response-content-disposition")).toBe("inline");
  });
});
