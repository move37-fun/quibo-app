import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  client: null as unknown,
  apply: vi.fn(),
  send: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => state.env[key] }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));
vi.mock("@/lib/whatsapp/apply-opt-out", () => ({
  applyOptOutKeyword: state.apply,
}));
vi.mock("@/lib/whatsapp/send", () => ({ sendWhatsAppMessage: state.send }));
// `supportedMediaMime` is the REAL predicate, not a stub: these tests assert which media
// types reach the copy at all, so faking it would make that routing untestable.
vi.mock("@/lib/whatsapp/meta-media", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp/meta-media")>()),
  copyMetaMedia: state.copy,
}));

import { GET, POST } from "./route";

beforeEach(() => {
  state.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3000",
    META_WHATSAPP_VERIFY_TOKEN: "verify-secret",
    META_WHATSAPP_APP_SECRET: "app-secret",
    META_WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
    META_WHATSAPP_PHONE_NUMBER_ID: "123",
    META_WHATSAPP_FROM: "+15555550100",
    META_WHATSAPP_TEST_RECIPIENTS: "+33695409569",
  };
  state.client = null;
  state.apply.mockReset();
  state.send.mockReset().mockResolvedValue({ ok: false });
  state.copy.mockReset().mockResolvedValue({
    storagePath: "messages/00000000-0000-4000-8000-000000000001",
    mimeType: "application/pdf",
  });
});

function documentFixture(document: Record<string, unknown> = {}) {
  return event({
    messages: [
      {
        id: "wamid.document",
        from: "33695409569",
        timestamp: String(Math.floor(Date.now() / 1000) - 30),
        type: "document",
        document: {
          id: "123456789",
          filename: "statement.pdf",
          mime_type: "application/pdf",
          ...document,
        },
      },
    ],
  });
}

function documentClient() {
  let row: Record<string, unknown> | null = null;
  let leadRows: { id: string; mobile: string }[] = [];
  const updates: Record<string, unknown>[] = [];
  const client = {
    from: (table: string) =>
      table === "leads"
        ? { select: async () => ({ data: leadRows, error: null }) }
        : {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: row, error: null }),
              }),
            }),
            upsert: async (values: Record<string, unknown>) => {
              if (!row)
                row = { id: "00000000-0000-4000-8000-000000000001", ...values };
              return { error: null };
            },
            update: (values: Record<string, unknown>) => {
              const predicates: Record<string, unknown> = {};
              const query = {
                eq: (key: string, value: unknown) => {
                  predicates[key] = value;
                  return query;
                },
                select: async () => {
                  if (
                    !row ||
                    Object.entries(predicates).some(
                      ([key, value]) => row?.[key] !== value,
                    )
                  )
                    return { data: [], error: null };
                  updates.push(values);
                  row = { ...row, ...values };
                  return { data: [{ id: row.id }], error: null };
                },
              };
              return query;
            },
          },
  };
  return {
    client,
    get row() {
      return row;
    },
    updates,
    setLeads: (rows: typeof leadRows) => {
      leadRows = rows;
    },
  };
}

/** A non-document media message. None of these types carries a filename. */
function mediaFixture(type: "image" | "audio" | "video", mimeType: string) {
  return event({
    messages: [
      {
        id: `wamid.${type}`,
        from: "33695409569",
        timestamp: String(Math.floor(Date.now() / 1000) - 30),
        type,
        [type]: { id: "123456789", mime_type: mimeType },
      },
    ],
  });
}

// A photographed CIS statement is the commonest way a statement arrives, so an image has
// to travel the same path a PDF does, filename aside.
it("copies an inbound photo and leaves its filename null", async () => {
  const db = documentClient();
  state.client = db.client;
  state.copy.mockResolvedValue({
    storagePath: "messages/00000000-0000-4000-8000-000000000001",
    mimeType: "image/jpeg",
  });

  expect(
    (await POST(await request(mediaFixture("image", "image/jpeg")))).status,
  ).toBe(200);
  expect(state.copy).toHaveBeenCalledWith(db.client, {
    mediaId: "123456789",
    messageId: "00000000-0000-4000-8000-000000000001",
    claimedMimeType: "image/jpeg",
  });
  expect(db.row).toMatchObject({
    media_id: "123456789",
    media_filename: null,
    media_state: "ready",
    media_storage_path: "messages/00000000-0000-4000-8000-000000000001",
  });
});

// The point of recording an uncopyable type is recovery: Meta keeps the object for about
// 30 days, so the media id is the only thing standing between us and a permanent loss.
// The copy must NOT be attempted, or we would download a video just to discard it.
it.each([
  ["audio", "audio/ogg"],
  ["video", "video/mp4"],
] as const)(
  "records a %s message's media id without downloading it",
  async (type, mimeType) => {
    const db = documentClient();
    state.client = db.client;

    expect(
      (await POST(await request(mediaFixture(type, mimeType)))).status,
    ).toBe(200);
    expect(state.copy).not.toHaveBeenCalled();
    expect(db.row).toMatchObject({
      media_id: "123456789",
      media_mime_type: mimeType,
      media_state: "unavailable",
      media_storage_path: null,
      status: "received",
    });
  },
);

it("copies a new document from an unmatched sender and skips a completed duplicate", async () => {
  const db = documentClient();
  state.client = db.client;
  expect((await POST(await request(documentFixture()))).status).toBe(200);
  expect(state.copy).toHaveBeenCalledWith(db.client, {
    mediaId: "123456789",
    messageId: "00000000-0000-4000-8000-000000000001",
    claimedMimeType: "application/pdf",
  });
  expect(db.row).toMatchObject({
    lead_id: null,
    body: "[WhatsApp document]",
    media_id: "123456789",
    media_filename: "statement.pdf",
    media_state: "ready",
    status: "received",
    media_storage_path: "messages/00000000-0000-4000-8000-000000000001",
  });
  expect((await POST(await request(documentFixture()))).status).toBe(200);
  expect(state.copy).toHaveBeenCalledTimes(1);
});

it("retries a transient failed document copy against the same message row", async () => {
  const db = documentClient();
  state.client = db.client;
  state.copy.mockRejectedValueOnce(new Error("temporary"));
  expect((await POST(await request(documentFixture()))).status).toBe(500);
  expect(db.row).toMatchObject({
    media_state: "unavailable",
    status: "receiving",
  });
  expect((await POST(await request(documentFixture()))).status).toBe(200);
  expect(state.copy).toHaveBeenCalledTimes(2);
  expect(state.copy.mock.calls[0][1].messageId).toBe(
    state.copy.mock.calls[1][1].messageId,
  );
  expect(db.row).toMatchObject({ media_state: "ready", status: "received" });
});

it("does not downgrade a successful concurrent document copy when another delivery fails", async () => {
  const db = documentClient();
  state.client = db.client;
  let rejectFirst: (error: Error) => void = () => {};
  state.copy.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectFirst = reject;
      }),
  );
  const first = POST(await request(documentFixture()));
  await vi.waitFor(() => expect(state.copy).toHaveBeenCalledTimes(1));
  const second = POST(await request(documentFixture()));
  expect((await second).status).toBe(200);
  rejectFirst(new Error("temporary"));
  expect((await first).status).toBe(500);
  expect(db.row).toMatchObject({ media_state: "ready", status: "received" });
  expect(
    db.updates.filter((update) => update.media_state === "unavailable"),
  ).toHaveLength(0);
});

it("keeps oversized and malformed document messages visible without a link", async () => {
  const oversized = documentClient();
  state.client = oversized.client;
  state.copy.mockResolvedValue({ unavailable: true, reason: "too_large" });
  expect((await POST(await request(documentFixture()))).status).toBe(200);
  expect(oversized.row).toMatchObject({
    media_state: "unavailable",
    status: "received",
  });
  expect(oversized.row?.media_storage_path).toBeNull();

  const malformed = documentClient();
  state.client = malformed.client;
  expect(
    (await POST(await request(documentFixture({ id: undefined })))).status,
  ).toBe(200);
  expect(malformed.row).toMatchObject({
    media_state: "unavailable",
    status: "received",
  });
});
async function request(payload: unknown, secret = "app-secret") {
  const body = JSON.stringify(payload);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  return new Request("https://staging.quibo.co.uk/api/meta/whatsapp", {
    method: "POST",
    body,
    headers: {
      "x-hub-signature-256": `sha256=${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`,
    },
  });
}
function event(value: object, id = "456", phone = "123") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phone },
              ...value,
            },
          },
        ],
      },
    ],
  };
}
it("answers only the configured Meta verification challenge", async () => {
  expect(
    (
      await GET(
        new Request(
          "https://staging.quibo.co.uk/api/meta/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42",
        ),
      )
    ).status,
  ).toBe(403);
  expect(
    await (
      await GET(
        new Request(
          "https://staging.quibo.co.uk/api/meta/whatsapp?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=42",
        ),
      )
    ).text(),
  ).toBe("42");
  state.env.BASE_URL = "https://quibo.co.uk";
  expect(
    (await GET(new Request("https://quibo.co.uk/api/meta/whatsapp"))).status,
  ).toBe(404);
});
it("rejects invalid signatures before accessing storage", async () => {
  expect((await POST(await request(event({}), "wrong"))).status).toBe(403);
});
it("ignores signed events for a different account or phone", async () => {
  expect((await POST(await request(event({}, "other")))).status).toBe(200);
  expect((await POST(await request(event({}, "456", "other")))).status).toBe(
    200,
  );
});
it.each([
  [
    "https://staging.quibo.co.uk",
    "1156673040873524",
    "+447414145403",
    "jrfyfzmvrepjnlefimwm",
    "1283969978125193",
  ],
  [
    "https://quibo.co.uk",
    "1283969978125193",
    "+447728327316",
    "symmsokstcriudmhjdna",
    "1156673040873524",
  ],
])(
  "routes only the assigned real phone's callbacks on %s",
  async (origin, phone, from, project, other) => {
    Object.assign(state.env, {
      BASE_URL: origin,
      SUPABASE_URL: `https://${project}.supabase.co`,
      META_WHATSAPP_PHONE_NUMBER_ID: phone,
      META_WHATSAPP_FROM: from,
      META_WHATSAPP_BUSINESS_ACCOUNT_ID: "1140247398511626",
    });
    expect(
      (
        await GET(
          new Request(
            `${origin}/api/meta/whatsapp?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=42`,
          ),
        )
      ).status,
    ).toBe(200);
    // No DB client: a matching callback needs storage; the other phone is ignored first.
    expect(
      (await POST(await request(event({}, "1140247398511626", phone)))).status,
    ).toBe(503);
    expect(
      (await POST(await request(event({}, "1140247398511626", other)))).status,
    ).toBe(200);
  },
);
it("preserves event time, retries a failed STOP, and skips completed duplicates", async () => {
  let saved = false;
  let completed = false;
  const stored: Record<string, unknown>[] = [];
  const chain = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({
      data: saved ? { status: completed ? "received" : "receiving" } : null,
      error: null,
    }),
    // biome-ignore lint/suspicious/noThenProperty: Supabase builders are intentionally thenable.
    then: (
      resolve: (result: { error: null; data: { id: string }[] }) => unknown,
    ) => {
      completed = true;
      return Promise.resolve(resolve({ error: null, data: [{ id: "row" }] }));
    },
    select: vi.fn().mockReturnThis(),
  };
  const client = {
    from: vi.fn((table: string) => {
      if (table === "leads")
        return {
          select: async () => ({
            data: [{ id: "lead", mobile: "+33695409569" }],
            error: null,
          }),
        };
      return {
        select: () => chain,
        upsert: async (row: Record<string, unknown>, options: unknown) => {
          stored.push(row);
          expect(options).toMatchObject({ ignoreDuplicates: true });
          saved = true;
          return { error: null };
        },
        update: () => chain,
      };
    }),
  };
  state.client = client;
  state.apply
    .mockResolvedValueOnce({ changedLeadIds: [], writeFailed: true })
    .mockResolvedValue({ changedLeadIds: ["lead"], writeFailed: false });
  const payload = event({
    messages: [
      {
        id: "wamid.in",
        from: "33695409569",
        timestamp: String(Math.floor(Date.now() / 1000) - 30),
        type: "text",
        text: { body: "STOP" },
      },
    ],
  });
  expect((await POST(await request(payload))).status).toBe(500);
  expect(completed).toBe(false);
  expect((await POST(await request(payload))).status).toBe(200);
  expect(stored[0]).toMatchObject({
    twilio_sid: "meta:wamid.in",
    body: "STOP",
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+33695409569",
    to_number: "+15555550100",
    lead_id: "lead",
  });
  expect(new Date(stored[0].sent_at as string).getTime()).toBeLessThan(
    Date.now() - 20000,
  );
  expect(state.apply).toHaveBeenCalledWith(
    client,
    "stop",
    "+33695409569",
    "meta:wamid.in",
  );
  expect((await POST(await request(payload))).status).toBe(200);
  // Duplicate upserts must not refresh sent_at in storage or send acknowledgements.
  expect(stored).toHaveLength(2);
  expect(state.apply).toHaveBeenCalledTimes(2);
  expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.send).toHaveBeenCalledWith(
    "+33695409569",
    expect.stringContaining("unsubscribed"),
  );
});
it("applies delivery receipts conditionally so an old sent event cannot overwrite read", async () => {
  const filter = vi.fn((_column: string, _values: string[]) => ({
    select: async () => ({ data: [{ id: "row" }], error: null }),
  }));
  const eq = vi.fn().mockReturnThis();
  const update = vi.fn(() => ({ eq, in: filter }));
  const chain = { eq, in: filter };
  eq.mockReturnValue(chain);
  state.client = { from: () => ({ update }) };
  expect(
    (
      await POST(
        await request(
          event({
            statuses: [
              {
                id: "wamid.out",
                status: "delivered",
                recipient_id: "33695409569",
              },
            ],
          }),
        ),
      )
    ).status,
  ).toBe(200);
  expect(update).toHaveBeenCalledWith({ status: "delivered" });
  expect(eq).toHaveBeenCalledWith("twilio_sid", "meta:wamid.out");
  expect(filter).toHaveBeenCalledWith(
    "status",
    expect.arrayContaining(["accepted", "sent"]),
  );
  expect(filter.mock.calls[0][1]).not.toContain("read");
});

it("retries a delivery receipt that beats the outbound history insert", async () => {
  const chain = {
    eq: vi.fn().mockReturnThis(),
    in: () => chain,
    select: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    // biome-ignore lint/suspicious/noThenProperty: Supabase builders are thenable.
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(resolve({ data: [], error: null })),
  };
  state.client = { from: () => ({ update: () => chain, select: () => chain }) };
  expect(
    (
      await POST(
        await request(
          event({
            statuses: [
              {
                id: "wamid.early",
                status: "read",
                recipient_id: "33695409569",
              },
            ],
          }),
        ),
      )
    ).status,
  ).toBe(500);
});

it("logs only numeric delivery failure codes after validating the account and recipient", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const chain = {
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    select: async () => ({ data: [{ id: "row" }], error: null }),
  };
  state.client = { from: () => ({ update: () => chain }) };
  const value = {
    statuses: [
      {
        id: "wamid.failure",
        recipient_id: "33695409569",
        status: "failed",
        errors: [
          {
            code: 131042,
            title: "private provider text",
            error_data: { details: "private details" },
          },
        ],
      },
    ],
  };
  try {
    expect(
      (await POST(await request(event(value, "wrong-account")))).status,
    ).toBe(200);
    expect(log).not.toHaveBeenCalled();
    const otherRecipient = {
      statuses: value.statuses.map((status) => ({
        ...status,
        recipient_id: "447700900123",
      })),
    };
    expect((await POST(await request(event(otherRecipient)))).status).toBe(200);
    expect(log).not.toHaveBeenCalled();
    expect((await POST(await request(event(value)))).status).toBe(200);
    expect(log).toHaveBeenCalledExactlyOnceWith({
      event: "meta_message_delivery_failed",
      codes: [131042],
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
    expect(JSON.stringify(log.mock.calls)).not.toContain("33695409569");
  } finally {
    log.mockRestore();
  }
});
