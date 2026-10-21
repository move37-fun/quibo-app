import { beforeEach, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const documents = vi.hoisted(() => ({
  resolve: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@/lib/contact/store", () => ({ getContactStore: () => ({ save }) }));
vi.mock("@/lib/upload/resolve-case-request", () => ({
  resolveCaseRequest: documents.resolve,
}));
vi.mock("@/lib/contact/documents", () => ({
  saveContactDocuments: documents.save,
}));

import { POST } from "./route";

beforeEach(() => {
  save.mockReset().mockResolvedValue({ ok: true, id: "saved" });
  documents.resolve.mockReset().mockResolvedValue({ leadId: "verified-lead" });
  documents.save
    .mockReset()
    .mockResolvedValue({ ok: true, id: "with-documents" });
});

function request(extra: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Dave",
      email: "dave@example.com",
      message: "Please help.",
      consent: true,
      ...extra,
    }),
  });
}

it("saves sanitized attribution separately from the original message", async () => {
  expect(
    (
      await POST(
        request({
          sourcePage: "/upload/private-token/questions?case=secret",
          entryPoint: "footer",
        }),
      )
    ).status,
  ).toBe(201);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      message: "Please help.",
      sourcePage: "/upload/[token]/questions",
      entryPoint: "footer",
    }),
  );
  expect(JSON.stringify(save.mock.calls)).not.toContain("private-token");
});

it("accepts older clients without attribution and ignores invalid metadata", async () => {
  for (const extra of [
    {},
    { sourcePage: "https://evil.example/secret", entryPoint: "/secret" },
  ]) {
    expect((await POST(request(extra))).status).toBe(201);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourcePage: null, entryPoint: null }),
    );
  }
});

it("still refuses messages without consent", async () => {
  expect((await POST(request({ consent: false }))).status).toBe(400);
  expect(save).not.toHaveBeenCalled();
});

it.each([
  [{ tradeSelection: "carpenter" }, "Carpenter"],
  [{ tradeSelection: "brickie", selfDescribedTrade: "stale" }, "Bricklayer"],
  [
    { tradeSelection: "other", selfDescribedTrade: "  Stone mason  " },
    "Stone mason",
  ],
  [{ tradeSelection: "" }, undefined],
] as const)(
  "saves the standardized optional trade %j",
  async (input, trade) => {
    expect((await POST(request(input))).status).toBe(201);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ trade }));
  },
);

it.each([
  { tradeSelection: "bogus" },
  { tradeSelection: "other" },
  { tradeSelection: "other", selfDescribedTrade: "x".repeat(81) },
])("rejects an invalid supplied trade: %j", async (input) => {
  expect((await POST(request(input))).status).toBe(400);
  expect(save).not.toHaveBeenCalled();
  expect(documents.save).not.toHaveBeenCalled();
});

it("continues accepting a legacy contact client's trade", async () => {
  expect((await POST(request({ trade: "plumber" }))).status).toBe(201);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ trade: "Plumber" }),
  );
});

function multipart(
  files = [
    new File(["%PDF-1.4\nfixture"], "p60.pdf", { type: "application/pdf" }),
  ],
  ownership: unknown = { kind: "token", token: "private-token" },
) {
  const body = new FormData();
  for (const [key, value] of Object.entries({
    name: "Dave",
    email: "dave@example.com",
    message: "I also had a PAYE job.",
    consent: "true",
    leadId: "attacker-lead",
  }))
    body.set(key, value);
  if (ownership !== undefined) body.set("ownership", JSON.stringify(ownership));
  for (const file of files) body.append("files", file);
  return new Request("http://localhost/api/contact", { method: "POST", body });
}

it("saves supporting PDFs against the server-verified case", async () => {
  expect((await POST(multipart())).status).toBe(201);
  expect(documents.save).toHaveBeenCalledWith(
    expect.objectContaining({
      message: "I also had a PAYE job.",
      consent: true,
    }),
    expect.arrayContaining([expect.objectContaining({ name: "p60.pdf" })]),
    "verified-lead",
  );
  expect(save).not.toHaveBeenCalled();
});

it("refuses an invalid supplied case proof before storing bytes", async () => {
  documents.resolve.mockResolvedValue(null);
  expect((await POST(multipart())).status).toBe(404);
  expect(documents.save).not.toHaveBeenCalled();
});

it("preserves the session MFA gate before storing documents", async () => {
  documents.resolve.mockResolvedValue(new Response(null, { status: 403 }));
  expect((await POST(multipart())).status).toBe(403);
  expect(documents.save).not.toHaveBeenCalled();
});

it("accepts general support attachments without trusting an asserted lead id", async () => {
  const req = multipart();
  const body = await req.formData();
  body.delete("ownership");
  expect(
    (await POST(new Request(req.url, { method: "POST", body }))).status,
  ).toBe(201);
  expect(documents.resolve).not.toHaveBeenCalled();
  expect(documents.save).toHaveBeenCalledWith(
    expect.not.objectContaining({ leadId: "attacker-lead" }),
    expect.anything(),
    undefined,
  );
});

it("saves a custom trade with a multipart attachment enquiry", async () => {
  const req = multipart();
  const body = await req.formData();
  body.set("tradeSelection", "other");
  body.set("selfDescribedTrade", "  Stone mason  ");
  expect(
    (await POST(new Request(req.url, { method: "POST", body }))).status,
  ).toBe(201);
  expect(documents.save).toHaveBeenCalledWith(
    expect.objectContaining({ trade: "Stone mason" }),
    expect.anything(),
    "verified-lead",
  );
});

it("rejects invalid attachment types before storing the enquiry", async () => {
  expect(
    (
      await POST(
        multipart([new File(["<script>"], "bad.html", { type: "text/html" })]),
      )
    ).status,
  ).toBe(400);
  expect(documents.save).not.toHaveBeenCalled();
});
