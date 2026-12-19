import { createHash } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import exifr from "exifr";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/shared/lib/prisma";
import { getS3Client, S3_BUCKET } from "@/shared/lib/s3";

import { readCaptureOneGrant } from "@/shared/lib/captureOneGrant";

export async function POST(req: NextRequest) {
  if (!await readCaptureOneGrant(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Invalid publishing token" }, { status: 401 });
  }
  const length = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 1 || length > 128 * 1024 * 1024) {
    return NextResponse.json({ error: "Invalid upload length" }, { status: 413 });
  }
  const data = await req.formData();
  const file = data.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Missing JPEG" }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes[0] !== 255 || bytes[1] !== 216) return NextResponse.json({ error: "Invalid JPEG" }, { status: 400 });
  const raw = await exifr.parse(bytes);
  if (!String(raw?.Copyright ?? "").trim()) return NextResponse.json({ error: "Missing Copyright" }, { status: 422 });
  const albumIds = Array.from(new Set(data.getAll("album").map(String)));
  const tagIds = Array.from(new Set(data.getAll("tag").map(String)));
  const [albums, tags] = await Promise.all([
    prisma.album.count({ where: { id: { in: albumIds } } }),
    prisma.tag.count({ where: { id: { in: tagIds } } }),
  ]);
  if (albums !== albumIds.length || tags !== tagIds.length) {
    return NextResponse.json({ error: "Refresh albums and tags" }, { status: 409 });
  }
  const exifData: Record<string, string> = {};
  for (const key of ["Copyright", "Make", "Model", "LensModel", "FNumber", "ExposureTime", "ISO", "FocalLength", "DateTimeOriginal", "latitude", "longitude"]) {
    if (raw[key] != null) exifData[key] = String(raw[key]);
  }
  const s3Key = "photos/capture-one/" + createHash("sha256").update(bytes).digest("hex") + ".jpg";
  await getS3Client().send(new PutObjectCommand({
    Bucket: S3_BUCKET, Key: s3Key, Body: bytes, ContentType: "image/jpeg", ACL: "public-read",
  }));
  const id = await prisma.$transaction(async tx => {
    const photo = await tx.photo.upsert({
      where: { s3Key }, update: {}, create: { s3Key, exifData, shotAt: raw.DateTimeOriginal ?? null },
      select: { id: true },
    });
    await tx.photoAlbum.createMany({ data: albumIds.map(albumId => ({ albumId, photoId: photo.id })), skipDuplicates: true });
    await tx.photoTag.createMany({ data: tagIds.map(tagId => ({ tagId, photoId: photo.id })), skipDuplicates: true });
    return photo.id;
  });
  return NextResponse.json({ id });
}

