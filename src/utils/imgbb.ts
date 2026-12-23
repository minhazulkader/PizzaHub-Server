import { env } from "../config/env.js";
import { ApiError } from "./ApiError.js";

/** Upload an in-memory image buffer to ImgBB; returns hosted URL. Key stays server-side. */
export async function uploadToImgBB(buffer: Buffer, filename: string): Promise<string> {
  if (!env.imgbbApiKey) throw new ApiError(503, "Image upload is not configured (IMGBB_API_KEY missing)");
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(buffer)]), filename);
  let res: Response;
  try {
    res = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`, {
      method: "POST",
      body: form,
    });
  } catch {
    throw new ApiError(502, "Image upload failed: could not reach ImgBB");
  }
  if (!res.ok) throw new ApiError(502, "Image upload failed: ImgBB rejected the image");
  const json = (await res.json()) as { data?: { url?: string } };
  const url = json.data?.url;
  if (!url) throw new ApiError(502, "Image upload failed: no URL returned");
  return url;
}
