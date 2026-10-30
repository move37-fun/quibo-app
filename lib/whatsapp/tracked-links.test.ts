import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as Record<string, string>[],
  fail: false,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: (table: string) => {
      if (table !== "whatsapp_tracked_links") throw new Error("wrong table");
      return {
        insert: async (rows: Record<string, string>[]) => {
          if (!h.fail) h.rows.push(...rows);
          return { error: h.fail ? { message: "unavailable" } : null };
        },
      };
    },
  }),
}));

import { prepareTrackedWhatsAppPayload } from "./tracked-links";

beforeEach(() => {
  h.rows = [];
  h.fail = false;
});

it("replaces a private Quibo URL and preserves punctuation and destination", async () => {
  const result = await prepareTrackedWhatsAppPayload(
    {
      kind: "text",
      body: "Open https://quibo.co.uk/upload/secret?x=1, please.",
    },
    "https://quibo.co.uk",
  );
  expect(result.messageId).toMatch(/^[0-9a-f-]{36}$/);
  expect(result.payload).toEqual({
    kind: "text",
    body: expect.stringMatching(
      /^Open https:\/\/quibo\.co\.uk\/go\/[A-Za-z0-9_-]+, please\.$/,
    ),
  });
  expect(h.rows).toEqual([
    expect.objectContaining({
      message_id: result.messageId,
      destination_url: "https://quibo.co.uk/upload/secret?x=1",
    }),
  ]);
});

it.each(["*", "_", "~", "`"])(
  "preserves WhatsApp %s formatting around a private link",
  async (marker) => {
    const result = await prepareTrackedWhatsAppPayload(
      {
        kind: "text",
        body: `Open ${marker}https://quibo.co.uk/upload/secret${marker}.`,
      },
      "https://quibo.co.uk",
    );
    expect(result.payload).toEqual({
      kind: "text",
      body: expect.stringMatching(
        new RegExp(
          `^Open \\${marker}https://quibo\\.co\\.uk/go/[a-f0-9]{48}\\${marker}\\.$`,
        ),
      ),
    });
    expect(h.rows[0]?.destination_url).toBe(
      "https://quibo.co.uk/upload/secret",
    );
  },
);

it("gives repeat messages independent ids for the same destination", async () => {
  const payload = {
    kind: "template" as const,
    contentSid: "HX1",
    variables: { "1": "https://quibo.co.uk/estimate/secret" },
  };
  const first = await prepareTrackedWhatsAppPayload(
    payload,
    "https://quibo.co.uk",
  );
  const second = await prepareTrackedWhatsAppPayload(
    payload,
    "https://quibo.co.uk",
  );
  expect(first.messageId).not.toBe(second.messageId);
  expect(first.payload).not.toEqual(second.payload);
  expect(h.rows).toHaveLength(2);
});

it("tracks both links in one message with one message id", async () => {
  const result = await prepareTrackedWhatsAppPayload(
    { kind: "text", body: "https://quibo.co.uk/a and https://quibo.co.uk/b" },
    "https://quibo.co.uk",
  );
  expect(result.trackingIds).toHaveLength(2);
  expect(new Set(h.rows.map((row) => row.message_id))).toEqual(
    new Set([result.messageId]),
  );
});

it.each([
  "https://quibo.co.uk.evil.test/upload/a",
  "https://evil.test@quibo.co.uk/upload/a",
  "http://quibo.co.uk/upload/a",
  "https://quibo.co.uk/go/abc",
  "https://staging.quibo.co.uk/upload/a",
])("does not track ineligible URL %s", async (url) => {
  const payload = { kind: "text" as const, body: `Visit ${url}` };
  const result = await prepareTrackedWhatsAppPayload(
    payload,
    "https://quibo.co.uk",
  );
  expect(result).toEqual({ payload, messageId: null, trackingIds: [] });
  expect(h.rows).toHaveLength(0);
});

it("fails before handing out a link when the mapping write fails", async () => {
  h.fail = true;
  await expect(
    prepareTrackedWhatsAppPayload(
      { kind: "text", body: "https://quibo.co.uk/upload/secret" },
      "https://quibo.co.uk",
    ),
  ).rejects.toThrow("Could not prepare tracked WhatsApp link.");
});
