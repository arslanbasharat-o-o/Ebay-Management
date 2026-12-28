import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { extractLabelIdentifiers, isLabelIdentifier, normalizeLabelIdentifier } from "./label-identifiers";

const execute = promisify(execFile);
export const MAX_LABEL_BYTES = 12 * 1024 * 1024;
type LabelFormat = "pdf" | "png" | "jpg" | "webp";

export function detectLabelFormat(bytes: Uint8Array): LabelFormat | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.subarray(0, 5).toString() === "%PDF-") return "pdf";
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}

// Limit simultaneous native OCR processes in each server instance.
let activeJobs = 0;
export class LabelOcrBusyError extends Error {}
export class LabelOcrInputError extends Error {}

export async function readLabelIdentifiers(bytes: Uint8Array, format: LabelFormat): Promise<string[]> {
  if (activeJobs >= 2) throw new LabelOcrBusyError("Label scanning is busy. Try again shortly.");
  activeJobs++;
  let directory: string | undefined;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const run = async (command: string, args: string[]) => {
    const result = await execute(command, args, {
      signal: controller.signal,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, OMP_THREAD_LIMIT: "1", LC_ALL: "C" },
    });
    return result.stdout;
  };

  try {
    directory = await mkdtemp(path.join(tmpdir(), "return-label-"));
    const input = path.join(directory, `label.${format}`);
    const text: string[] = [];
    let images: string[];
    if (format === "pdf") {
      await writeFile(input, bytes, { mode: 0o600 });
      const info = await run("pdfinfo", [input]);
      const pages = Number(info.match(/^Pages:\s*(\d+)/m)?.[1] || 0);
      if (!pages || pages > 3) throw new LabelOcrInputError("Use a label PDF with up to 3 pages.");
      text.push(await run("pdftotext", ["-f", "1", "-l", "3", "-layout", input, "-"]));
      await run("pdftoppm", ["-f", "1", "-l", "3", "-scale-to", "2400", "-png", input, path.join(directory, "page")]);
      images = (await readdir(directory)).filter((name) => /^page-\d+\.png$/.test(name)).sort().map((name) => path.join(directory!, name));
    } else {
      // Honor camera orientation and bound the pixels passed to native OCR tools.
      const image = path.join(directory, "normalized.png");
      await sharp(bytes, { limitInputPixels: 60_000_000, failOn: "error" })
        .rotate()
        .resize({ width: 2600, height: 2600, fit: "inside", withoutEnlargement: true })
        .png()
        .toFile(image);
      images = [image];
    }

    for (const image of images) {
      // Barcode decoding may fail when a photo contains no readable barcode.
      const [ocr, barcode] = await Promise.allSettled([
        run("tesseract", [image, "stdout", "-l", "eng", "--psm", "11"]),
        run("zbarimg", ["--quiet", "--raw", image]),
      ]);
      if (ocr.status === "rejected" && barcode.status === "rejected" && !text.some((t) => extractLabelIdentifiers(t).length)) {
        throw new Error("The label could not be read.");
      }
      if (ocr.status === "fulfilled") text.push(ocr.value);
      if (barcode.status === "fulfilled") {
        for (const value of barcode.value.split(/\r?\n/).map((line) => line.trim())) {
          if (isLabelIdentifier(value)) text.push(`Tracking number: ${normalizeLabelIdentifier(value)}`);
        }
      }
    }
    return extractLabelIdentifiers(text.join("\n"));
  } finally {
    clearTimeout(timeout);
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      activeJobs--;
    }
  }
}
