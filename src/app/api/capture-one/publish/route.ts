import { createHash } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import exifr from "exifr";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/shared/lib/prisma";
import { getS3Client, S3_BUCKET } from "@/shared/lib/s3";

import { readCaptureOneGrant } from "@/shared/lib/captureOneGrant";
import { getPhotoUrl } from "@/shared/utils/getPhotoUrl";

const maxBytes = 128 * 1024 * 1024;
const failed = (error: string, status: number) => NextResponse.json({ error }, { status });
const checksum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function POST(req: NextRequest) {
  if (!await readCaptureOneGrant(req.headers.get("authorization"))) {
    return failed("Invalid publishing token", 401);
  }
  let bytes: Buffer;
  let uploadRequired = false;
  let albumIds: string[];
  let tagIds: string[];
  if (req.headers.get("content-type")?.startsWith("application/json")) {
    const body = await req.json().catch(() => null);
    if (typeof body?.hash !== "string" || !/^[a-f0-9]{64}$/.test(body.hash) ||
        !Array.isArray(body.albumIds) || !body.albumIds.every((id: unknown) => typeof id === "string") ||
        !Array.isArray(body.tagIds) || !body.tagIds.every((id: unknown) => typeof id === "string")) {
      return failed("Invalid publication details", 400);
    }
    albumIds = Array.from(new Set<string>(body.albumIds));
    tagIds = Array.from(new Set<string>(body.tagIds));
    try {
      const object = await fetch(getPhotoUrl(`photos/capture-one/${body.hash}.jpg`), {
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (!object.ok) return failed(`Could not read uploaded JPEG from storage (HTTP ${object.status})`, 502);
      const length = Number(object.headers.get("content-length"));
      if (length < 2 || length > maxBytes) return failed("Invalid stored JPEG length", 422);
      bytes = Buffer.from(await object.arrayBuffer());
      if (bytes.length !== length || checksum(bytes) !== body.hash) return failed("Stored JPEG verification failed", 422);
    } catch (error) {
      console.error("[Capture One read uploaded file]", error);
      return failed("Could not verify the JPEG in storage", 502);
    }
  } else {
    const length = Number(req.headers.get("content-length"));
    if (!Number.isSafeInteger(length) || length < 1 || length > maxBytes) {
      return failed("Invalid upload length", 413);
    }
    const data = await req.formData().catch(() => null);
    const file = data?.get("file");
    if (!data || !file || typeof file === "string") return failed("Missing JPEG", 400);
    bytes = Buffer.from(await file.arrayBuffer());
    albumIds = Array.from(new Set(data.getAll("album").map(String)));
    tagIds = Array.from(new Set(data.getAll("tag").map(String)));
    uploadRequired = true;
  }
  if (bytes[0] !== 255 || bytes[1] !== 216) return failed("Invalid JPEG", 400);
  const raw = await exifr.parse(bytes).catch(() => null);
  if (!String(raw?.Copyright ?? "").trim()) return failed("Missing or unreadable EXIF Copyright", 422);
  const s3Key = `photos/capture-one/${checksum(bytes)}.jpg`;
  if (uploadRequired) {
    try {
      await getS3Client().send(new PutObjectCommand({
        Bucket: S3_BUCKET, Key: s3Key, Body: bytes, ContentType: "image/jpeg", ACL: "public-read",
      }), { abortSignal: AbortSignal.timeout(30_000) });
    } catch (error) {
      console.error("[Capture One legacy storage upload]", error);
      return failed("Storage upload failed", 502);
    }
  }
  const exifData: Record<string, string> = {};
  for (const key of ["Copyright", "Make", "Model", "LensModel", "FNumber", "ExposureTime", "ISO", "FocalLength", "DateTimeOriginal", "latitude", "longitude"]) {
    if (raw[key] != null) exifData[key] = String(raw[key]);
  }
  const date = raw.DateTimeOriginal;
  const shotAt = date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
  try {
    const id = await prisma.$transaction(async tx => {
      const [albums, tags] = await Promise.all([
        tx.album.count({ where: { id: { in: albumIds } } }),
        tx.tag.count({ where: { id: { in: tagIds } } }),
      ]);
      if (albums !== albumIds.length || tags !== tagIds.length) return null;
      const photo = await tx.photo.upsert({
        where: { s3Key }, update: {}, create: { s3Key, exifData, shotAt },
        select: { id: true },
      });
      if (albumIds.length) await tx.photoAlbum.createMany({ data: albumIds.map(albumId => ({ albumId, photoId: photo.id })), skipDuplicates: true });
      if (tagIds.length) await tx.photoTag.createMany({ data: tagIds.map(tagId => ({ tagId, photoId: photo.id })), skipDuplicates: true });
      return photo.id;
    });
    return id ? NextResponse.json({ id }) : failed("Refresh albums and tags", 409);
  } catch (error) {
    console.error("[Capture One save photo]", error);
    return failed("JPEG reached storage but the gallery could not save the photo", 503);
  }
}

