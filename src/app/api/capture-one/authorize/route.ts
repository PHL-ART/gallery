import { getServerSession } from "next-auth";
import { encode } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/shared/lib/auth";
import { readCaptureOneGrant } from "@/shared/lib/captureOneGrant";

export async function GET(req: NextRequest) {
  const grant = await readCaptureOneGrant(req.headers.get("authorization"));
  const headers = { "Cache-Control": "no-store" };
  if (!grant) return new NextResponse(null, { status: 401, headers });
  return NextResponse.json({ expiresAt: grant.exp }, { headers });
}

export async function POST(req: NextRequest) {
  const origin = process.env.NEXTAUTH_URL;
  if (!origin || req.headers.get("origin") !== new URL(origin).origin)
    return new NextResponse(null, { status: 403 });
  const session = await getServerSession(authOptions);
  if (!session) return new NextResponse(null, { status: 401 });
  const token = await encode({ secret: process.env.NEXTAUTH_SECRET!, salt: "capture-one-publish",
    token: { scope: "capture-one:publish" }, maxAge: 8 * 3600 });
  return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
}
