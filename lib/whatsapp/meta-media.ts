import type { SupabaseClient } from "@supabase/supabase-js";
import { readEnv } from "@/lib/env";

// The bucket id is fixed by migration 20261106130000 and predates image support, so the
// name still says "documents" while the contents are any copyable media. Renaming it would
// mean moving every stored object, which buys nothing.
export const WHATSAPP_DOCUMENT_BUCKET = "whatsapp-documents";
const MAX_BYTES = 15 * 1024 * 1024;
/**
 * Media we are willing to pull out of Meta and hold in private storage.
 *
 * Images are here because subbies overwhelmingly PHOTOGRAPH their CIS statements rather
 * than scanning them, so excluding them discarded the most common way a statement arrives.
 * Everything absent from this set (audio, video, stickers) is still recorded on the message
 * row but never downloaded.
 */
const SUPPORTED_MEDIA_MIME_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function mime(value: string | null): string {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

/**
 * Whether a MIME type is one we copy. Exported so the webhook can refuse an audio or video
 * message from its CLAIMED type alone, without spending two Graph round trips to learn that
 * a 60 MB video was never going to be stored.
 */
export function supportedMediaMime(value: string | null): boolean {
  return SUPPORTED_MEDIA_MIME_TYPES.has(mime(value));
}

async function readBounded(
  response: Response,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!response.body) throw new Error("Meta media download failed");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.byteLength;
  }
  return bytes;
}

/**
 * Copy one inbound Meta media object into private storage.
 *
 * Handles documents and images alike: the MIME whitelist is the only gate, so adding a
 * type to `SUPPORTED_MEDIA_MIME_TYPES` is all it takes to support it.
 */
export async function copyMetaMedia(
  client: SupabaseClient,
  input: { mediaId: string; messageId: string; claimedMimeType: string },
): Promise<
  | { storagePath: string; mimeType: string }
  | { unavailable: true; reason: "too_large" | "unsupported" }
> {
  const version = readEnv("META_WHATSAPP_GRAPH_VERSION");
  const token = readEnv("META_WHATSAPP_ACCESS_TOKEN");
  if (
    !/^v\d+\.\d+$/.test(version ?? "") ||
    !token ||
    !/^\d+$/.test(input.mediaId)
  )
    throw new Error("Meta media configuration unavailable");

  const credentials = { Authorization: `Bearer ${token}` };
  const metadataResponse = await fetch(
    `https://graph.facebook.com/${version}/${input.mediaId}`,
    {
      headers: credentials,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!metadataResponse.ok) throw new Error("Meta media lookup failed");
  const metadata = (await metadataResponse.json().catch(() => null)) as {
    id?: unknown;
    url?: unknown;
    mime_type?: unknown;
    file_size?: unknown;
    sha256?: unknown;
  } | null;
  if (metadata?.id !== input.mediaId || typeof metadata.url !== "string")
    throw new Error("Meta media URL unavailable");
  let url: URL;
  try {
    url = new URL(metadata.url);
  } catch {
    throw new Error("Meta media URL unavailable");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "lookaside.fbsbx.com" ||
    url.port
  )
    throw new Error("Meta media URL unavailable");

  const size = Number(metadata.file_size);
  if (!Number.isSafeInteger(size) || size <= 0)
    throw new Error("Meta media size unavailable");
  if (size > MAX_BYTES) return { unavailable: true, reason: "too_large" };
  const mediaMime = mime(
    typeof metadata.mime_type === "string" ? metadata.mime_type : null,
  );
  const claimedMime = mime(input.claimedMimeType);
  if (
    !supportedMediaMime(mediaMime) ||
    (claimedMime && claimedMime !== mediaMime)
  )
    return { unavailable: true, reason: "unsupported" };

  const downloaded = await fetch(url.href, {
    headers: credentials,
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
  });
  if (!downloaded.ok) throw new Error("Meta media download failed");
  const downloadedMime = mime(downloaded.headers.get("content-type"));
  if (downloadedMime && downloadedMime !== mediaMime)
    return { unavailable: true, reason: "unsupported" };
  const bytes = await readBounded(downloaded);
  if (!bytes) return { unavailable: true, reason: "too_large" };
  if (bytes.byteLength !== size) throw new Error("Meta media size mismatch");
  if (typeof metadata.sha256 === "string") {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    if (hash !== metadata.sha256.toLowerCase())
      throw new Error("Meta media hash mismatch");
  }

  const storagePath = `messages/${input.messageId}`;
  const { error } = await client.storage
    .from(WHATSAPP_DOCUMENT_BUCKET)
    .upload(storagePath, bytes, { contentType: mediaMime, upsert: true });
  if (error) {
    console.error({ event: "meta_media_storage_failed" });
    throw new Error("Meta media storage failed");
  }
  return { storagePath, mimeType: mediaMime };
}
