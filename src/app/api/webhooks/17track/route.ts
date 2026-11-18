import { NextRequest, NextResponse } from "next/server";
import { process17TrackWebhookPayload, verify17TrackSignature } from "@/lib/tracking/17track";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  if (!(await verify17TrackSignature(rawBody, request.headers.get("sign")))) {
    return NextResponse.json({ error: "Invalid tracking provider signature." }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  try {
    await process17TrackWebhookPayload(payload);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[POST /api/webhooks/17track] Error:", error);
    return NextResponse.json({ error: "Tracking update could not be saved." }, { status: 500 });
  }
}
