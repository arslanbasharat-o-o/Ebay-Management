import { NextRequest, NextResponse } from "next/server";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { detectLabelFormat, LabelOcrBusyError, LabelOcrInputError, MAX_LABEL_BYTES, readLabelIdentifiers } from "@/lib/rma/label-ocr";

export const runtime = "nodejs";
export const maxDuration = 60;

async function readLimitedBody(req: NextRequest): Promise<ArrayBuffer> {
  const limit = MAX_LABEL_BYTES + 64 * 1024;
  if (Number(req.headers.get("content-length") || 0) > limit) throw new RangeError("File too large");
  const reader = req.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new RangeError("File too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body.buffer;
}

export async function POST(req: NextRequest) {
  try {
    const token = await getSessionTokenFromCookies(req.cookies);
    const session = token ? await validateAndTouchSession(token) : null;
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.RMA_VIEW);

    if (req.headers.get("sec-fetch-site") === "cross-site") {
      return NextResponse.json({ error: "This request is not allowed." }, { status: 403 });
    }
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
      return NextResponse.json({ error: "Choose a PDF or image file." }, { status: 400 });
    }
    const body = await readLimitedBody(req);
    const form = await new Response(body, { headers: { "content-type": contentType } }).formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Choose a PDF or image file." }, { status: 400 });
    }
    if (file.size > MAX_LABEL_BYTES) throw new RangeError("File too large");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const format = detectLabelFormat(bytes);
    if (!format) return NextResponse.json({ error: "Use a PDF, JPG, PNG, or WebP file." }, { status: 400 });

    const identifiers = await readLabelIdentifiers(bytes, format);
    return NextResponse.json({ identifiers });
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: "The label must be 12 MB or smaller." }, { status: 413 });
    if (error instanceof LabelOcrInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof LabelOcrBusyError) return NextResponse.json({ error: error.message }, { status: 429 });
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 403) return NextResponse.json({ error: "You don't have access to returns." }, { status });
    console.error("Return label scan failed:", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Couldn't read this label. Try a clearer file or enter its tracking number." }, { status: 422 });
  }
}
