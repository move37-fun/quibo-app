import { expect, it, vi } from "vitest";
import {
  ensureRendererReady,
  handleRenderRequest,
  type RendererContainer,
  type Timing,
} from "./runtime";

function fixture() {
  let now = 0;
  const timing: Timing = {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  };
  const fetch = vi.fn(async (request: Request) =>
    new URL(request.url).pathname === "/health"
      ? new Response("ok")
      : new Response("%PDF-converted", {
          headers: { "content-type": "application/pdf" },
        }),
  );
  const container: RendererContainer = {
    running: false,
    start: vi.fn(() => {
      container.running = true;
    }),
    setInactivityTimeout: vi.fn().mockResolvedValue(undefined),
    getTcpPort: () => ({ fetch }),
  };
  return { container, timing, fetch };
}
function request(html = "<html>test</html>") {
  const form = new FormData();
  form.append("files", new Blob([html], { type: "text/html" }), "index.html");
  form.append("printBackground", "true");
  return new Request("https://renderer/forms/chromium/convert/html", {
    method: "POST",
    headers: {
      "x-quibo-rendering-profile": "gotenberg-v1",
      authorization: "must not reach renderer",
      cookie: "must not reach renderer",
    },
    body: form,
  });
}
it("cold_start_is_shared", async () => {
  const { container, timing, fetch } = fixture();
  await Promise.all([
    ensureRendererReady(container, timing),
    ensureRendererReady(container, timing),
  ]);
  expect(container.start).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});
it("running_is_not_readiness", async () => {
  const { container, timing, fetch } = fixture();
  container.running = true;
  fetch.mockResolvedValueOnce(new Response("waiting", { status: 503 }));
  await ensureRendererReady(container, timing);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(timing.now()).toBe(200);
});
it("temporary_allocation_retries_within_45000ms", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockRejectedValueOnce(
    new Error(
      "Could not provide an instance for this container. Please try again later.",
    ),
  );
  await ensureRendererReady(container, timing);
  expect(timing.now()).toBeLessThanOrEqual(45000);
});
it("unknown_start_error_refuses", async () => {
  const { container, timing } = fixture();
  vi.mocked(container.start).mockImplementation(() => {
    throw new Error("bad configuration with sensitive value");
  });
  await expect(ensureRendererReady(container, timing)).rejects.toMatchObject({
    code: "conversion_failed",
  });
  expect(container.start).toHaveBeenCalledOnce();
});
it("native_listener_startup_error_waits_then_converts_once", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockRejectedValueOnce(
    new Error(
      "The container is not listening in the TCP address 10.0.0.1:3000",
    ),
  );
  const response = await handleRenderRequest(request(), container, timing);
  expect(response.status).toBe(200);
  expect(fetch.mock.calls.map(([request]) => request.method)).toEqual([
    "GET",
    "GET",
    "POST",
  ]);
  expect(timing.now()).toBe(200);
});
it("native_listener_startup_error_exhausts_readiness_without_conversion", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockRejectedValue(
    new Error(
      "The container is not listening in the TCP address 10.0.0.1:3000",
    ),
  );
  const response = await handleRenderRequest(request(), container, timing);
  expect(response.status).toBe(503);
  expect(timing.now()).toBe(45000);
  expect(fetch.mock.calls.every(([request]) => request.method === "GET")).toBe(
    true,
  );
  expect(await response.json()).toEqual({ code: "startup_timeout" });
});
it("readiness_budget_is_bounded", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockResolvedValue(new Response("waiting", { status: 503 }));
  const response = await handleRenderRequest(request(), container, timing);
  expect(response.status).toBe(503);
  expect(timing.now()).toBe(45000);
  expect(await response.text()).not.toContain("waiting");
});
it("conversion_is_forwarded_once", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockImplementation(async (req) => {
    if (new URL(req.url).pathname === "/health") return new Response("ok");
    expect(req.headers.has("authorization")).toBe(false);
    expect(req.headers.has("cookie")).toBe(false);
    throw new Error("connection lost after POST");
  });
  const response = await handleRenderRequest(request(), container, timing);
  expect(response.status).toBe(502);
  expect(
    fetch.mock.calls.filter(([req]) => req.method === "POST"),
  ).toHaveLength(1);
});
it("oversized_stream_is_rejected_without_forwarding", async () => {
  const { container, timing, fetch } = fixture();
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(5 * 1024 * 1024 + 1));
    },
    cancel,
  });
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=test",
      "x-quibo-rendering-profile": "gotenberg-v1",
    },
    body: stream,
    duplex: "half",
  };
  const response = await handleRenderRequest(
    new Request("https://renderer/forms/chromium/convert/html", init),
    container,
    timing,
  );
  expect(cancel).toHaveBeenCalledOnce();
  expect(response.status).toBe(413);
  expect(fetch).not.toHaveBeenCalled();
});
it("inactivity_is_reset_on_reactivation", async () => {
  const { container, timing } = fixture();
  container.running = true;
  await ensureRendererReady(container, timing);
  expect(container.setInactivityTimeout).toHaveBeenCalledWith(60000);
});
it("unsupported_profile_or_route_refuses", async () => {
  const { container, timing, fetch } = fixture();
  const req = request();
  req.headers.set("x-quibo-rendering-profile", "gotenberg-v2");
  expect((await handleRenderRequest(req, container, timing)).status).toBe(400);
  expect(
    (
      await handleRenderRequest(
        new Request("https://renderer/forms/chromium/convert/url", {
          method: "POST",
        }),
        container,
        timing,
      )
    ).status,
  ).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});
it("concurrent_requests_keep_separate_bodies", async () => {
  const { container, timing, fetch } = fixture();
  fetch.mockImplementation(async (req) => {
    if (new URL(req.url).pathname === "/health") return new Response("ok");
    const data = await req.formData();
    const file = data.get("files") as File;
    return new Response(await file.text(), {
      headers: { "content-type": "application/pdf" },
    });
  });
  const responses = await Promise.all([
    handleRenderRequest(request("first"), container, timing),
    handleRenderRequest(request("second"), container, timing),
  ]);
  expect(await responses[0].text()).toBe("first");
  expect(await responses[1].text()).toBe("second");
  expect(responses[0].headers.get("x-quibo-rendering-profile")).toBe(
    "gotenberg-v1",
  );
});
it("rejects_outbound_controls_in_multipart", async () => {
  const { container, timing, fetch } = fixture();
  const data = new FormData();
  data.append(
    "downloadFrom",
    JSON.stringify([{ url: "https://secret.example" }]),
  );
  data.append("files", new Blob(["<html/>"]), "index.html");
  expect(
    (
      await handleRenderRequest(
        new Request("https://renderer/forms/chromium/convert/html", {
          method: "POST",
          headers: { "x-quibo-rendering-profile": "gotenberg-v1" },
          body: data,
        }),
        container,
        timing,
      )
    ).status,
  ).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
