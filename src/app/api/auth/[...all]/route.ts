import { auth } from "@/lib/auth/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { NextRequest, NextResponse } from "next/server";

const handler = toNextJsHandler(auth.handler);

export async function POST(req: NextRequest) {
  const url = new URL(req.url);

  // Fixture compatibility: route /api/auth/two-factor/verify to verifyTotp
  if (url.pathname.endsWith("/two-factor/verify")) {
    try {
      const cloned = req.clone();
      const body = await cloned.json().catch(() => ({}));
      const res = await auth.api.verifyTOTP({
        body: {
          code: body.code,
        },
        headers: req.headers,
        asResponse: true,
      });
      return res;
    } catch {
      return NextResponse.json(
        { error: { message: "We couldn't verify your sign-in. Please try again." } },
        { status: 400 }
      );
    }
  }

  return handler.POST(req);
}

export const GET = handler.GET;
