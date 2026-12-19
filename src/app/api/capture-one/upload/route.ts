import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextRequest, NextResponse } from "next/server";
import { readCaptureOneGrant } from "@/shared/lib/captureOneGrant";
import { getS3Client, S3_BUCKET } from "@/shared/lib/s3";

export async function POST(req: NextRequest) {
  if (!await readCaptureOneGrant(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Invalid publishing token" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  if (typeof body?.hash !== "string" || !/^[a-f0-9]{64}$/.test(body.hash) ||
      !Number.isSafeInteger(body.length) || body.length < 2 || body.length > 128 * 1024 * 1024) {
    return NextResponse.json({ error: "Invalid JPEG hash or length" }, { status: 400 });
  }
  try {
    const command = new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: `photos/capture-one/${body.hash}.jpg`,
      ContentLength: body.length,
      ContentType: "image/jpeg",
      ACL: "public-read",
    });
    const uploadUrl = await getSignedUrl(getS3Client(), command, { expiresIn: 600 });
    return NextResponse.json({ uploadUrl });
  } catch (error) {
    console.error("[Capture One prepare upload]", error);
    return NextResponse.json({ error: "Could not prepare storage upload" }, { status: 502 });
  }
}
