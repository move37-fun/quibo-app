import * as ImageManipulator from "expo-image-manipulator";
import { logger } from "./logger";
import { supabase } from "./supabase";

/**
 * Supabase Storage utility functions for uploading and managing photos
 */

/** App Starter template: profile avatars only. Add product buckets in your own migrations. */
export type StorageBucket = "user-avatars";

/**
 * Options for Supabase Storage image transformations (resize, quality, format).
 * Requires Supabase Pro plan; see https://supabase.com/docs/guides/storage/serving/image-transformations
 * Note: format is "origin" only per Supabase SDK types; omit to let server decide.
 *
 * Gate: Set EXPO_PUBLIC_IMAGE_TRANSFORMS_ENABLED=false to disable transforms when not on Pro.
 * Verify Pro plan in Supabase Dashboard → Project Settings → Billing; Storage → Image transformations.
 */
export interface ImageTransform {
  width?: number;
  height?: number;
  resize?: "cover" | "contain" | "fill";
  quality?: number;
  format?: "origin";
}

// Signed URL cache: avoid repeated createSignedUrl calls for the same image (e.g. list + prefetch)
const SIGNED_URL_CACHE_TTL_MS = 50 * 60 * 1000; // 50 min (signed URLs expire at 1h)
const SIGNED_URL_CACHE_MAX = 500;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function getSignedUrlCacheKey(
  bucket: string,
  objectKey: string,
  transform?: ImageTransform,
): string {
  const base = `${bucket}:${objectKey}`;
  if (!transform) return base;
  const w = transform.width ?? "";
  const h = transform.height ?? "";
  return `${base}_w${w}h${h}`;
}

// Image compression settings
const IMAGE_COMPRESSION_QUALITY = 0.8; // 80% quality - good balance between quality and size
const MAX_IMAGE_DIMENSION = 1920; // Maximum width or height in pixels

interface UploadResult {
  success: boolean;
  bucket?: string;
  objectKey?: string;
  publicUrl?: string;
  error?: string;
}

/**
 * Compress an image before uploading to reduce file size and improve upload speed
 * Resizes images larger than MAX_IMAGE_DIMENSION and applies JPEG compression
 */
async function compressImage(uri: string): Promise<string> {
  try {
    logger.debug("🗜️ Starting image compression for:", uri);

    // Get image info to check dimensions
    const imageInfo = await ImageManipulator.manipulateAsync(uri, [], {
      compress: 1,
      format: ImageManipulator.SaveFormat.JPEG,
    });

    logger.debug("🗜️ Original image info:", imageInfo);

    // Determine if resizing is needed
    const needsResize =
      imageInfo.width > MAX_IMAGE_DIMENSION ||
      imageInfo.height > MAX_IMAGE_DIMENSION;

    const actions: ImageManipulator.Action[] = [];

    if (needsResize) {
      // Calculate new dimensions maintaining aspect ratio
      const ratio = Math.min(
        MAX_IMAGE_DIMENSION / imageInfo.width,
        MAX_IMAGE_DIMENSION / imageInfo.height,
      );

      const newWidth = Math.round(imageInfo.width * ratio);
      const newHeight = Math.round(imageInfo.height * ratio);

      logger.debug(
        "🗜️ Resizing from",
        imageInfo.width,
        "x",
        imageInfo.height,
        "to",
        newWidth,
        "x",
        newHeight,
      );

      actions.push({
        resize: {
          width: newWidth,
          height: newHeight,
        },
      });
    }

    // Compress the image
    const result = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: IMAGE_COMPRESSION_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
    });

    logger.debug(
      "🗜️ Compression complete. New size:",
      result.width,
      "x",
      result.height,
    );
    logger.debug("🗜️ Compressed image URI:", result.uri);

    return result.uri;
  } catch (error) {
    console.error("🗜️ Image compression failed:", error);
    logger.warn("🗜️ Falling back to original image");
    // If compression fails, return original URI
    return uri;
  }
}

/** Options for uploadImage (e.g. upsert for avatar replace). */
export interface UploadImageOptions {
  /** If true, overwrite existing object at the same path (e.g. user avatar). */
  upsert?: boolean;
}

/**
 * Upload an image to a Supabase Storage bucket
 * Images are automatically compressed before uploading to improve speed
 */
export async function uploadImage(
  uri: string,
  bucket: StorageBucket,
  path: string,
  options?: UploadImageOptions,
): Promise<UploadResult> {
  try {
    logger.debug("📤 Uploading image:", { uri, bucket, path });

    // Validate URI
    if (!uri || uri.trim() === "") {
      console.error("📤 Invalid URI: empty or undefined");
      return {
        success: false,
        error: "Image URI is required",
      };
    }

    // Compress image before uploading (only for local files, not http/https URLs)
    let processedUri = uri;
    if (!uri.startsWith("http://") && !uri.startsWith("https://")) {
      logger.debug("📤 Compressing image before upload...");
      processedUri = await compressImage(uri);
    } else {
      logger.debug("📤 Skipping compression for remote URL");
    }

    logger.debug("📤 Fetching image from:", processedUri);

    const response = await fetch(processedUri);

    if (!response.ok) {
      console.error(
        "📤 Failed to fetch image:",
        response.status,
        response.statusText,
      );
      return {
        success: false,
        error: `Failed to fetch image: ${response.statusText}`,
      };
    }

    // Use ArrayBuffer instead of Blob: React Native/Hermes doesn't support passing
    // Blob to Supabase's upload (FormData.append fails with "Property 'blob' doesn't exist").
    const arrayBuffer = await response.arrayBuffer();
    const size = arrayBuffer.byteLength;

    // Determine file extension and content type from path (we no longer have blob.type)
    const pathExt = path.replace(/^.*\./, "").toLowerCase();
    const fileExt =
      pathExt && /^(jpg|jpeg|png|gif|webp)$/.test(pathExt) ? pathExt : "jpg";
    const fileName = path.endsWith(`.${fileExt}`) ? path : `${path}.${fileExt}`;
    const contentType =
      fileExt === "png"
        ? "image/png"
        : fileExt === "webp"
          ? "image/webp"
          : fileExt === "gif"
            ? "image/gif"
            : "image/jpeg";

    logger.debug(
      "📤 Final filename:",
      fileName,
      "Type:",
      contentType,
      "Size:",
      size,
      "bytes",
    );

    // Upload to Supabase Storage (ArrayBuffer works on both web and React Native)
    logger.debug(
      "📤 Calling supabase.storage.from(",
      bucket,
      ").upload(",
      fileName,
      ")",
    );

    const { data, error } = await supabase.storage
      .from(bucket)
      .upload(fileName, arrayBuffer, {
        cacheControl: "3600",
        upsert: options?.upsert ?? false,
        contentType,
      });

    if (error) {
      console.error("📤 Supabase upload error:", error);
      console.error("📤 Error details:", JSON.stringify(error, null, 2));
      return {
        success: false,
        error: error.message || "Upload failed",
      };
    }

    logger.debug("📤 Upload successful! Data:", data);

    // user-avatars is public-read (see migration): store stable /object/public/ URLs in profiles.profile_picture.
    const { data: pub } = supabase.storage.from(bucket).getPublicUrl(fileName);
    logger.debug("📤 user-avatars public URL:", pub.publicUrl);
    return {
      success: true,
      bucket,
      objectKey: fileName,
      publicUrl: pub.publicUrl,
    };
  } catch (error) {
    console.error("📤 Unexpected upload error:", error);
    console.error(
      "📤 Error stack:",
      error instanceof Error ? error.stack : "N/A",
    );
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to upload image",
    };
  }
}

/**
 * Delete an image from Supabase Storage
 */
export async function deleteImage(
  bucket: StorageBucket,
  objectKey: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    logger.debug("🗑️ Deleting image:", { bucket, objectKey });

    const { error } = await supabase.storage.from(bucket).remove([objectKey]);

    if (error) {
      console.error("🗑️ Delete error:", error);
      return {
        success: false,
        error: error.message,
      };
    }

    logger.debug("🗑️ Delete successful");
    return { success: true };
  } catch (error) {
    console.error("🗑️ Unexpected delete error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to delete image",
    };
  }
}

/**
 * Get a signed URL for an image in a private bucket
 * Signed URLs expire after 1 hour; results are cached for 50 min to speed up list/prefetch.
 * Optional transform uses Supabase image transformations when enabled.
 * Optional transform uses Supabase image transformations (requires Pro plan).
 */
export async function getPublicUrl(
  bucket: StorageBucket,
  objectKey: string,
  transform?: ImageTransform,
): Promise<string> {
  try {
    const cacheKey = getSignedUrlCacheKey(bucket, objectKey, transform);
    const now = Date.now();
    const cached = signedUrlCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.url;
    }

    // Evict oldest entries if at capacity
    if (signedUrlCache.size >= SIGNED_URL_CACHE_MAX) {
      let oldestKey: string | null = null;
      let oldestExp = Infinity;
      for (const [k, v] of signedUrlCache) {
        if (v.expiresAt < oldestExp) {
          oldestExp = v.expiresAt;
          oldestKey = k;
        }
      }
      if (oldestKey) signedUrlCache.delete(oldestKey);
    }

    // For private buckets, we need signed URLs with RLS
    // Set expiry to 1 hour (3600 seconds) for better security
    // Gate transforms behind env flag when not on Supabase Pro (see ImageTransform doc).
    const transformsEnabled =
      process.env.EXPO_PUBLIC_IMAGE_TRANSFORMS_ENABLED !== "false";
    const effectiveTransform =
      transform && transformsEnabled ? transform : undefined;
    const signOptions = effectiveTransform ? { transform: effectiveTransform } : undefined;
    let lastError: { message?: string } | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(objectKey, 3600, signOptions);

      if (!error && data?.signedUrl) {
        const url = data.signedUrl;
        signedUrlCache.set(cacheKey, {
          url,
          expiresAt: now + SIGNED_URL_CACHE_TTL_MS,
        });
        return url;
      }
      lastError = error;
      // Retry once on transient failures (e.g. network)
      const isObjectNotFound = error?.message
        ?.toLowerCase()
        .includes("object not found");
      if (isObjectNotFound || attempt > 0) break;
    }

    // Object not found or retry exhausted – don't spam logs
    const isObjectNotFound = lastError?.message
      ?.toLowerCase()
      .includes("object not found");
    if (!isObjectNotFound) {
      console.error("📸 Failed to create signed URL:", lastError);
    }
    // Fallback to public URL for user-avatars when signed URL creation fails.
    const { data: publicData } = supabase.storage
      .from(bucket)
      .getPublicUrl(objectKey);
    if (__DEV__ && !isObjectNotFound) {
      logger.warn(
        "📸 getPublicUrl: using fallback public URL (signed URL failed). Image may not load if bucket is private.",
        { bucket, objectKey: objectKey.slice(0, 40) },
      );
    }
    return publicData.publicUrl;
  } catch (error) {
    console.error("📸 Unexpected error creating signed URL:", error);
    // Fallback to public URL
    const { data } = supabase.storage.from(bucket).getPublicUrl(objectKey);
    return data.publicUrl;
  }
}

const USER_AVATARS_OBJECT_KEY_RE = /^[0-9a-f-]{36}\/avatar\.jpg$/i;

/**
 * Returns the user-avatars object key for profile photos, or null if `stored` is not ours.
 * Accepts legacy signed/public Supabase URLs, bare `{uuid}/avatar.jpg`, or current public object URLs.
 */
export function extractUserAvatarsObjectKey(
  stored: string | null | undefined,
): string | null {
  if (stored == null || stored.trim() === "") return null;
  const s = stored.trim();
  if (USER_AVATARS_OBJECT_KEY_RE.test(s)) return s;
  if (!s.startsWith("http://") && !s.startsWith("https://")) return null;
  try {
    const path = new URL(s).pathname;
    const markers = [
      "/object/sign/user-avatars/",
      "/object/public/user-avatars/",
    ] as const;
    for (const m of markers) {
      const i = path.indexOf(m);
      if (i !== -1) return decodeURIComponent(path.slice(i + m.length));
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Stable display URI for `profiles.profile_picture`: public Storage URL for our avatars, local URIs as-is, other https unchanged.
 * Legacy rows may hold expired signed URLs; we re-derive the object key and use `/object/public/user-avatars/...` (bucket must be public).
 */
export function resolveProfilePictureDisplayUri(
  stored: string | null | undefined,
): string | null {
  if (stored == null || stored.trim() === "") return null;
  const s = stored.trim();
  if (/^(file|content|blob|ph):/i.test(s)) return s;
  const key = extractUserAvatarsObjectKey(s);
  if (key) {
    const { data } = supabase.storage.from("user-avatars").getPublicUrl(key);
    return data.publicUrl;
  }
  return s;
}

/** Persists a stable public object URL when saving profile_picture (migrates legacy signed URLs). */
export function normalizeProfilePictureForDatabase(stored: string): string {
  const key = extractUserAvatarsObjectKey(stored);
  if (!key) return stored;
  const { data } = supabase.storage.from("user-avatars").getPublicUrl(key);
  return data.publicUrl;
}

/**
 * Generate a unique file path for uploads
 */
export function generateFilePath(prefix: string, filename: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 9);
  const cleanFilename = filename.replace(/[^a-zA-Z0-9.-]/g, "_");
  return `${prefix}/${timestamp}-${random}-${cleanFilename}`;
}
