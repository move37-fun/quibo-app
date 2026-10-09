import "server-only";
import { PDF } from "@libpdf/core";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { readEnv } from "@/lib/env";
import {
  MAX_RENDER_INPUT,
  MAX_RENDER_OUTPUT,
  RENDER_DEADLINE_MS,
  readBoundedBody,
  withAbort,
} from "./limits";
import { RenderFailure } from "./profiles";
export interface RenderBinding {
  fetch(request: Request): Promise<Response>;
}

/** Deployed rendering requires a service binding; the sole URL adapter is explicit local dev. */
export function resolveRenderBinding(_profile: "gotenberg-v1"): RenderBinding {
  const local = readEnv("GOTENBERG_LOCAL_URL");
  if (process.env.NODE_ENV === "development" && local) {
    let url: URL;
    try {
      url = new URL(local);
    } catch {
      throw new RenderFailure("not_configured");
    }
    if (
      url.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new RenderFailure("not_configured");
    const origin = url.origin;
    return {
      async fetch(request) {
        const target = new URL(new URL(request.url).pathname, origin);
        const response = await fetch(new Request(target, request));
        const headers = new Headers(response.headers);
        // This explicitly selected loopback endpoint uses the pinned Docker recipe.
        if (!headers.has("x-quibo-rendering-profile"))
          headers.set("x-quibo-rendering-profile", "gotenberg-v1");
        return new Response(response.body, {
          status: response.status,
          headers,
        });
      },
    };
  }
  try {
    const binding = (
      getCloudflareContext().env as unknown as { GOTENBERG_V1?: RenderBinding }
    ).GOTENBERG_V1;
    if (binding?.fetch) return binding;
  } catch {
    /* Outside a Worker context, no deployed transport is available. */
  }
  throw new RenderFailure("not_configured");
}

/** One conversion attempt, bounded from request serialization through complete PDF parsing. */
export async function renderHtmlPdf(
  input: { html: string; footerHtml: string; profile: "gotenberg-v1" },
  binding: RenderBinding,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), RENDER_DEADLINE_MS);
  const combined = signal
    ? AbortSignal.any([controller.signal, signal])
    : controller.signal;
  const started = Date.now();
  const correlationId = crypto.randomUUID();
  try {
    const html = new Blob([input.html], { type: "text/html" });
    const footer = new Blob([input.footerHtml], { type: "text/html" });
    if (html.size + footer.size > MAX_RENDER_INPUT)
      throw new RenderFailure("oversized");
    const form = new FormData();
    form.append("files", html, "index.html");
    form.append("files", footer, "footer.html");
    for (const [key, value] of Object.entries({
      printBackground: "true",
      preferCssPageSize: "true",
      failOnResourceLoadingFailed: "true",
      failOnResourceHttpStatusCodes: "[400,401,403,404,500,502,503,504]",
      paperWidth: "8.2677",
      paperHeight: "11.6929",
      marginTop: "0.63",
      marginBottom: "0.866",
      marginLeft: "0.63",
      marginRight: "0.63",
    }))
      form.append(key, value);
    const serialized = new Request(
      "https://quibo-renderer/forms/chromium/convert/html",
      { method: "POST", body: form },
    );
    const body = new Uint8Array(
      await withAbort(serialized.arrayBuffer(), combined),
    );
    if (body.byteLength > MAX_RENDER_INPUT)
      throw new RenderFailure("oversized");
    const request = new Request(serialized.url, {
      method: "POST",
      headers: {
        "content-type": serialized.headers.get("content-type") ?? "",
        "x-quibo-rendering-profile": input.profile,
      },
      body,
      redirect: "manual",
      signal: combined,
    });
    const response = await withAbort(binding.fetch(request), combined);
    if (!response.ok) {
      void response.body?.cancel();
      throw new RenderFailure("conversion_failed");
    }
    if (response.headers.get("x-quibo-rendering-profile") !== input.profile) {
      void response.body?.cancel();
      throw new RenderFailure("profile_mismatch");
    }
    if (
      !/^application\/pdf(?:;|$)/i.test(
        response.headers.get("content-type") ?? "",
      )
    ) {
      void response.body?.cancel();
      throw new RenderFailure("invalid_pdf");
    }
    const bytes = await readBoundedBody(
      response.body,
      MAX_RENDER_OUTPUT,
      combined,
    );
    try {
      if ((await PDF.load(bytes)).getPageCount() < 1) throw new Error();
    } catch {
      throw new RenderFailure("invalid_pdf");
    }
    if (combined.aborted) throw new RenderFailure("deadline");
    console.info(
      JSON.stringify({
        event: "pdf_render_client",
        profile: input.profile,
        correlationId,
        durationMs: Date.now() - started,
        outcome: "success",
        size: bytes.byteLength,
      }),
    );
    return bytes;
  } catch (error) {
    const failure =
      error instanceof RenderFailure
        ? error
        : new RenderFailure(
            combined.aborted ? "deadline" : "conversion_failed",
          );
    console.info(
      JSON.stringify({
        event: "pdf_render_client",
        profile: input.profile,
        correlationId,
        durationMs: Date.now() - started,
        outcome: failure.code,
      }),
    );
    throw failure;
  } finally {
    clearTimeout(deadline);
  }
}
