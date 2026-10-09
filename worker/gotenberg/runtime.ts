import {
  MAX_RENDER_INPUT,
  MAX_RENDER_OUTPUT,
  RENDER_DEADLINE_MS,
  readBoundedBody,
  withAbort,
} from "../../lib/pdf-rendering/limits";
import { RenderFailure } from "../../lib/pdf-rendering/profiles";
export interface RendererContainer {
  running: boolean;
  start(options: { enableInternet: boolean }): void;
  setInactivityTimeout(ms: number): Promise<void>;
  getTcpPort(port: number): { fetch(request: Request): Promise<Response> };
}
export type Timing = { now(): number; sleep(ms: number): Promise<void> };
export const runtimeTiming: Timing = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
const starting = new WeakMap<RendererContainer, Promise<void>>();
const transient = (error: unknown) =>
  error instanceof Error &&
  /could not provide an instance|container is not running|container is not listening in the TCP address|connection refused|connection reset|container.*not ready|container.*starting/i.test(
    error.message,
  );

/** Share cold startup only; each later activation still verifies HTTP readiness. */
export async function ensureRendererReady(
  container: RendererContainer,
  timing: Timing,
): Promise<void> {
  const pending = starting.get(container);
  if (pending) return pending;
  const promise = ready(container, timing);
  starting.set(container, promise);
  try {
    await promise;
  } finally {
    starting.delete(container);
  }
}
async function ready(container: RendererContainer, timing: Timing) {
  const deadline = timing.now() + 45_000;
  let backoff = 200;
  while (timing.now() < deadline) {
    try {
      if (!container.running) container.start({ enableInternet: false });
      await container.setInactivityTimeout(60_000);
      const signal = AbortSignal.timeout(
        Math.min(2_000, deadline - timing.now()),
      );
      const health = await withAbort(
        container
          .getTcpPort(3000)
          .fetch(new Request("http://container/health", { signal })),
        signal,
      );
      void health.body?.cancel();
      if (health.ok) return;
      if (![502, 503, 504].includes(health.status))
        throw new RenderFailure("conversion_failed");
    } catch (error) {
      if (
        !(error instanceof RenderFailure && error.code === "deadline") &&
        !transient(error)
      )
        throw new RenderFailure("conversion_failed");
    }
    await timing.sleep(Math.min(backoff, deadline - timing.now()));
    backoff = Math.min(backoff * 2, 2_000);
  }
  throw new RenderFailure("startup_timeout");
}
const fields = new Set([
  "files",
  "printBackground",
  "preferCssPageSize",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "paperWidth",
  "paperHeight",
  "failOnResourceLoadingFailed",
  "failOnResourceHttpStatusCodes",
]);

/** Private conversion contract: no arbitrary URLs, credentials or POST retries. */
export async function handleRenderRequest(
  request: Request,
  container: RendererContainer,
  timing: Timing,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const smoke = request.method === "GET" && path === "/health";
  if (
    !smoke &&
    !(request.method === "POST" && path === "/forms/chromium/convert/html")
  )
    return new Response(null, { status: 404 });
  if (request.headers.get("x-quibo-rendering-profile") !== "gotenberg-v1")
    return Response.json({ code: "invalid_request" }, { status: 400 });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RENDER_DEADLINE_MS);
  const signal = request.signal
    ? AbortSignal.any([controller.signal, request.signal])
    : controller.signal;
  const started = timing.now();
  let size = 0;
  try {
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    const contentType = request.headers.get("content-type") ?? "";
    if (!smoke) {
      if (!contentType.startsWith("multipart/form-data;"))
        throw new RenderFailure("invalid_request");
      bytes = await readBoundedBody(request.body, MAX_RENDER_INPUT, signal);
      const form = await new Response(bytes, {
        headers: { "content-type": contentType },
      }).formData();
      let indexes = 0;
      for (const [key, value] of form) {
        if (!fields.has(key)) throw new RenderFailure("invalid_request");
        if (key === "files") {
          if (
            typeof value === "string" ||
            !["index.html", "footer.html"].includes(value.name)
          )
            throw new RenderFailure("invalid_request");
          if (value.name === "index.html") indexes++;
        } else if (typeof value !== "string")
          throw new RenderFailure("invalid_request");
      }
      if (indexes !== 1) throw new RenderFailure("invalid_request");
    }
    await withAbort(ensureRendererReady(container, timing), signal);
    if (smoke) return Response.json({ ready: true, profile: "gotenberg-v1" });
    const conversion = new Request(
      "http://container/forms/chromium/convert/html",
      {
        method: "POST",
        headers: { "content-type": contentType },
        body: bytes,
        redirect: "manual",
        signal,
      },
    );
    const response = await withAbort(
      container.getTcpPort(3000).fetch(conversion),
      signal,
    );
    if (
      !response.ok ||
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/pdf")
    ) {
      void response.body?.cancel();
      throw new RenderFailure("conversion_failed");
    }
    const output = await readBoundedBody(
      response.body,
      MAX_RENDER_OUTPUT,
      signal,
    );
    size = output.byteLength;
    console.info(
      JSON.stringify({
        event: "pdf_render",
        profile: "gotenberg-v1",
        durationMs: timing.now() - started,
        outcome: "success",
        size,
      }),
    );
    return new Response(output, {
      headers: {
        "content-type": "application/pdf",
        "cache-control": "no-store",
        "x-quibo-rendering-profile": "gotenberg-v1",
      },
    });
  } catch (error) {
    const code =
      error instanceof RenderFailure ? error.code : "conversion_failed";
    console.info(
      JSON.stringify({
        event: "pdf_render",
        profile: "gotenberg-v1",
        durationMs: timing.now() - started,
        outcome: code,
        size,
      }),
    );
    const status =
      code === "oversized"
        ? 413
        : code === "invalid_request"
          ? 400
          : code === "startup_timeout"
            ? 503
            : code === "deadline"
              ? 504
              : 502;
    return Response.json({ code }, { status });
  } finally {
    clearTimeout(timer);
  }
}
