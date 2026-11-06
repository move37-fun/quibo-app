import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  upload: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => state.env[key] }));

import { copyMetaDocument } from "./meta-media";

const messageId = "00000000-0000-4000-8000-000000000001";
const client = {
  storage: { from: () => ({ upload: state.upload }) },
} as unknown as SupabaseClient;
const metadata = (extra: Record<string, unknown> = {}) => ({
  id: "123456789",
  url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/123?hash=abc",
  mime_type: "application/pdf",
  file_size: 4,
  ...extra,
});

beforeEach(() => {
  state.env = {
    META_WHATSAPP_GRAPH_VERSION: "v23.0",
    META_WHATSAPP_ACCESS_TOKEN: "secret-token",
  };
  state.upload.mockReset().mockResolvedValue({ error: null });
  vi.unstubAllGlobals();
});

it("stores an authenticated Meta download at the message's deterministic private path", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(metadata()))
    .mockResolvedValueOnce(
      new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
    );
  vi.stubGlobal("fetch", fetcher);

  expect(
    await copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).toEqual({
    storagePath: `messages/${messageId}`,
    mimeType: "application/pdf",
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][0]).toBe(
    "https://graph.facebook.com/v23.0/123456789",
  );
  expect(fetcher.mock.calls[1][0]).toBe(metadata().url);
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    redirect: "manual",
    headers: { Authorization: "Bearer secret-token" },
  });
  expect(state.upload).toHaveBeenCalledWith(
    `messages/${messageId}`,
    expect.any(Uint8Array),
    expect.objectContaining({ contentType: "application/pdf", upsert: true }),
  );
});

it("accepts the hexadecimal SHA-256 Meta supplies and rejects altered bytes", async () => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("%PDF"),
  );
  const sha256 = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(metadata({ sha256 })))
      .mockResolvedValueOnce(
        new Response("%PDF", {
          headers: { "content-type": "application/pdf" },
        }),
      ),
  );
  await expect(
    copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).resolves.toMatchObject({ storagePath: `messages/${messageId}` });
  expect(state.upload).toHaveBeenCalledTimes(1);

  state.upload.mockClear();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(metadata({ sha256: "0".repeat(64) })),
      )
      .mockResolvedValueOnce(
        new Response("%PDF", {
          headers: { "content-type": "application/pdf" },
        }),
      ),
  );
  await expect(
    copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).rejects.toThrow("Meta media hash mismatch");
  expect(state.upload).not.toHaveBeenCalled();
});

it("rejects a media URL outside Meta's download host before sending credentials", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json(metadata({ url: "https://evil.example/file" })),
    );
  vi.stubGlobal("fetch", fetcher);
  await expect(
    copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).rejects.toThrow("Meta media URL unavailable");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(state.upload).not.toHaveBeenCalled();
});

it("marks over-limit media unavailable before downloading it", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json(metadata({ file_size: 15 * 1024 * 1024 + 1 })),
    );
  vi.stubGlobal("fetch", fetcher);
  expect(
    await copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).toEqual({ unavailable: true, reason: "too_large" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("marks a MIME mismatch unavailable without uploading unverified bytes", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(Response.json(metadata({ mime_type: "image/png" }))),
  );
  expect(
    await copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).toEqual({ unavailable: true, reason: "unsupported" });
  expect(state.upload).not.toHaveBeenCalled();
});

it.each(["text/html", "application/x-msdownload", "application/octet-stream"])(
  "does not save an active or unknown document type: %s",
  async (mediaType) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json(metadata({ mime_type: mediaType })));
    vi.stubGlobal("fetch", fetcher);
    expect(
      await copyMetaDocument(client, {
        mediaId: "123456789",
        messageId,
        claimedMimeType: mediaType,
      }),
    ).toEqual({ unavailable: true, reason: "unsupported" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(state.upload).not.toHaveBeenCalled();
  },
);

it("does not follow a download redirect or upload its response", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(metadata()))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example" },
        }),
      ),
  );
  await expect(
    copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).rejects.toThrow("Meta media download failed");
  expect(state.upload).not.toHaveBeenCalled();
});

it("throws on storage failure without logging token or contents", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  state.upload.mockResolvedValue({ error: new Error("secret-token %PDF") });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(metadata()))
      .mockResolvedValueOnce(
        new Response("%PDF", {
          headers: { "content-type": "application/pdf" },
        }),
      ),
  );
  await expect(
    copyMetaDocument(client, {
      mediaId: "123456789",
      messageId,
      claimedMimeType: "application/pdf",
    }),
  ).rejects.toThrow("Meta document storage failed");
  expect(JSON.stringify(logged.mock.calls)).not.toContain("secret-token");
  expect(JSON.stringify(logged.mock.calls)).not.toContain("%PDF");
  logged.mockRestore();
});
