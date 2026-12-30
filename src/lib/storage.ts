/**
 * Mirrors BusConnect-web's lib/storage.ts, adapted for RN: there's no
 * File/Blob-from-disk shortcut, so the picked asset is read as base64 via
 * expo-file-system and decoded to an ArrayBuffer for upload. Uploads go
 * device -> R2 directly via a short-lived presigned PUT URL (see
 * BusConnect-api's UploadsController) — replaces the old direct-to-
 * Supabase-Storage upload.
 */
import * as FileSystem from "expo-file-system/legacy";
import { decode } from "base64-arraybuffer";

const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

async function uploadViaPresign(
  accessToken: string,
  bucket: "passenger-photos" | "bus-hire-photos",
  path: string,
  uri: string,
  contentType: string,
): Promise<string> {
  const res = await fetch(`${API_BASE}/uploads/presign`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ bucket, path, contentType }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Could not get an upload URL (${res.status}).`);
  }
  const { uploadUrl, publicUrl } = await res.json();

  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: decode(base64),
  });
  if (!putRes.ok) throw new Error(`Upload failed (${putRes.status}).`);

  return publicUrl;
}

export async function uploadPassengerPhoto(accessToken: string, uri: string): Promise<string> {
  const ext = uri.split(".").pop()?.split("?")[0] || "jpg";
  const path = `avatar-${Date.now()}.${ext}`;
  const contentType = ext === "png" ? "image/png" : "image/jpeg";
  return uploadViaPresign(accessToken, "passenger-photos", path, uri, contentType);
}

/** Same shape as uploadPassengerPhoto — a listing photo isn't sensitive
 *  either, public bucket, folder-per-user. */
export async function uploadBusHirePhoto(accessToken: string, uri: string): Promise<string> {
  const ext = uri.split(".").pop()?.split("?")[0] || "jpg";
  const path = `${Date.now()}-${Math.round(Math.random() * 1e6)}.${ext}`;
  const contentType = ext === "png" ? "image/png" : "image/jpeg";
  return uploadViaPresign(accessToken, "bus-hire-photos", path, uri, contentType);
}
