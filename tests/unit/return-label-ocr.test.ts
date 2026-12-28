import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LabelOcrInputError, readLabelIdentifiers } from "@/lib/rma/label-ocr";

describe("return label OCR pipeline", () => {
  let directory: string;

  async function command(name: string, script: string) {
    const file = path.join(directory, name);
    await writeFile(file, `#!/bin/sh\n${script}\n`);
    await chmod(file, 0o755);
  }

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "label-pipeline-test-"));
    vi.stubEnv("TMPDIR", directory);
    vi.stubEnv("PATH", `${directory}:${process.env.PATH}`);
    await command("pdfinfo", "printf 'Pages: 1\\n'");
    await command("pdftotext", "printf 'Order ID: 24-15367-37868\\n'");
    await command("pdftoppm", 'for arg do last="$arg"; done; printf image > "$last-1.png"');
    await command("tesseract", "printf 'Tracking number: 9400100200300400500601\\n'");
    await command("zbarimg", "printf '1Z999AA10123456784\\n'");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it("combines PDF text, rendered page OCR and barcodes, then removes temporary files", async () => {
    const ids = await readLabelIdentifiers(Buffer.from("%PDF-1.7"), "pdf");
    expect(ids).toEqual(expect.arrayContaining(["24-15367-37868", "9400100200300400500601", "1Z999AA10123456784"]));
    expect((await readdir(directory)).some((name) => name.startsWith("return-label-"))).toBe(false);
  });

  it("normalizes image files before OCR", async () => {
    const image = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "white" } }).webp().toBuffer();
    const ids = await readLabelIdentifiers(image, "webp");
    expect(ids).toEqual(expect.arrayContaining(["9400100200300400500601", "1Z999AA10123456784"]));
    expect((await readdir(directory)).some((name) => name.startsWith("return-label-"))).toBe(false);
  });

  it("rejects oversized PDF page counts and cleans up", async () => {
    await command("pdfinfo", "printf 'Pages: 4\\n'");
    await expect(readLabelIdentifiers(Buffer.from("%PDF-1.7"), "pdf")).rejects.toBeInstanceOf(LabelOcrInputError);
    expect((await readdir(directory)).some((name) => name.startsWith("return-label-"))).toBe(false);
  });

  it("cleans up after an invalid image", async () => {
    await expect(readLabelIdentifiers(Buffer.from("invalid"), "png")).rejects.toThrow();
    expect((await readdir(directory)).some((name) => name.startsWith("return-label-"))).toBe(false);
  });
});
