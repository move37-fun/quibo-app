import { RenderFailure } from "./profiles";
export const MAX_RENDER_INPUT = 5 * 1024 * 1024;
export const MAX_RENDER_OUTPUT = 20 * 1024 * 1024;
export const RENDER_DEADLINE_MS = 120_000;

/** Enforce a deadline even when a transport does not observe its AbortSignal. */
export function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(new RenderFailure("deadline"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new RenderFailure("deadline"));
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Bound streamed bytes before buffering; cancel stalled or oversized streams. */
export async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) throw new RenderFailure("invalid_request");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await withAbort(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new RenderFailure("oversized");
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
