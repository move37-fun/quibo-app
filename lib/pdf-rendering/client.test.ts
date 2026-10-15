import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { renderHtmlPdf, resolveRenderBinding } from "./client";

const mocks = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({ env: mocks.env }),
}));
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => process.env[key] }));
const input = {
  html: "<html>test</html>",
  footerHtml: "<html>Footer</html>",
  profile: "gotenberg-v1" as const,
};
const pdf = readFileSync("public/hmrc/SA103S-2026.pdf");
const response = () =>
  new Response(pdf, {
    headers: {
      "content-type": "application/pdf",
      "x-quibo-rendering-profile": "gotenberg-v1",
    },
  });
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  mocks.env = {};
});
it("missing_private_binding_refuses", () => {
  expect(() => resolveRenderBinding("gotenberg-v1")).toThrow("not_configured");
});
it("production_never_uses_local_url", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("GOTENBERG_LOCAL_URL", "http://localhost:3000");
  expect(() => resolveRenderBinding("gotenberg-v1")).toThrow("not_configured");
});
it.each([
  "https://localhost:3000",
  "http://localhost.attacker.example:3000",
  "http://user:pass@localhost:3000",
  "http://localhost:3000/path",
])("invalid_loopback_configuration_refuses: %s", (url) => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("GOTENBERG_LOCAL_URL", url);
  expect(() => resolveRenderBinding("gotenberg-v1")).toThrow();
});
it("local_development_adapter_can_tag_untagged_pinned_renderer", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("GOTENBERG_LOCAL_URL", "http://127.0.0.1:3091");
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(pdf, { headers: { "content-type": "application/pdf" } }),
    );
  vi.stubGlobal("fetch", fetch);
  expect(
    await renderHtmlPdf(input, resolveRenderBinding("gotenberg-v1")),
  ).toEqual(new Uint8Array(pdf));
  expect(new URL(fetch.mock.calls[0][0].url).host).toBe("127.0.0.1:3091");
});
it("private_binding_multipart_contains_only_supplied_documents", async () => {
  const fetch = vi.fn(async (req: Request) => {
    const form = await req.formData();
    expect((form.getAll("files") as File[]).map((file) => file.name)).toEqual([
      "index.html",
      "footer.html",
    ]);
    expect(form.get("failOnResourceLoadingFailed")).toBe("true");
    expect(req.redirect).toBe("manual");
    return response();
  });
  expect(await renderHtmlPdf(input, { fetch })).toEqual(new Uint8Array(pdf));
  expect(fetch).toHaveBeenCalledOnce();
});
it("redirect_and_wrong_profile_refuse", async () => {
  await expect(
    renderHtmlPdf(input, {
      fetch: async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://other.example" },
        }),
    }),
  ).rejects.toMatchObject({ code: "conversion_failed" });
  const wrong = response();
  wrong.headers.set("x-quibo-rendering-profile", "gotenberg-v2");
  await expect(
    renderHtmlPdf(input, { fetch: async () => wrong }),
  ).rejects.toMatchObject({ code: "profile_mismatch" });
});
it("stream_without_content_length_obeys_limit", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(20 * 1024 * 1024 + 1));
    },
    cancel,
  });
  await expect(
    renderHtmlPdf(input, {
      fetch: async () =>
        new Response(body, {
          headers: {
            "content-type": "application/pdf",
            "x-quibo-rendering-profile": "gotenberg-v1",
          },
        }),
    }),
  ).rejects.toMatchObject({ code: "oversized" });
  expect(cancel).toHaveBeenCalledOnce();
});
it("deadline_aborts_once", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn((_req: Request) => new Promise<Response>(() => {}));
  const promise = renderHtmlPdf(input, { fetch });
  const assertion = expect(promise).rejects.toMatchObject({ code: "deadline" });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(120001);
  await assertion;
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0].signal.aborted).toBe(true);
});
it("lost_conversion_response_is_not_replayed", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("sensitive provider body"));
  await expect(renderHtmlPdf(input, { fetch })).rejects.toMatchObject({
    code: "conversion_failed",
  });
  expect(fetch).toHaveBeenCalledOnce();
});
it("invalid_content_type_or_pdf_refuses", async () => {
  await expect(
    renderHtmlPdf(input, {
      fetch: async () =>
        new Response(pdf, {
          headers: {
            "content-type": "text/html",
            "x-quibo-rendering-profile": "gotenberg-v1",
          },
        }),
    }),
  ).rejects.toMatchObject({ code: "invalid_pdf" });
  await expect(
    renderHtmlPdf(input, {
      fetch: async () =>
        new Response("invalid", {
          headers: {
            "content-type": "application/pdf",
            "x-quibo-rendering-profile": "gotenberg-v1",
          },
        }),
    }),
  ).rejects.toMatchObject({ code: "invalid_pdf" });
});
