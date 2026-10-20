import { beforeEach, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const documents = vi.hoisted(() => ({
  resolve: vi.fn(),
  paid: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@/lib/contact/store", () => ({ getContactStore: () => ({ save }) }));
vi.mock("@/lib/upload/resolve-case-request", () => ({
  resolveCaseRequest: documents.resolve,
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({ successfulPaymentForLead: documents.paid }),
}));
vi.mock("@/lib/contact/documents", () => ({
  saveContactDocuments: documents.save,
}));

import { POST } from "./route";

beforeEach(() => {
  save.mockReset().mockResolvedValue({ ok: true, id: "saved" });
  documents.resolve.mockReset().mockResolvedValue({ leadId: "verified-lead" });
  documents.paid.mockReset().mockResolvedValue({ id: "paid" });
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

function multipart(
  files = [
    new File(["%PDF-1.4\nfixture"], "p60.pdf", { type: "application/pdf" }),
  ],
) {
  const body = new FormData();
  for (const [key, value] of Object.entries({
    name: "Dave",
    email: "dave@example.com",
    message: "I also had a PAYE job.",
    consent: "true",
    ownership: JSON.stringify({ kind: "token", token: "private-token" }),
    leadId: "attacker-lead",
  }))
    body.set(key, value);
  for (const file of files) body.append("files", file);
  return new Request("http://localhost/api/contact", { method: "POST", body });
}

it("saves supporting PDFs against the server-verified paid case", async () => {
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

it.each(["missing-owner", "unpaid"])(
  "refuses document submissions for %s before storing bytes",
  async (mode) => {
    if (mode === "missing-owner") documents.resolve.mockResolvedValue(null);
    else documents.paid.mockResolvedValue(null);
    expect((await POST(multipart())).status).toBe(
      mode === "missing-owner" ? 404 : 409,
    );
    expect(documents.save).not.toHaveBeenCalled();
  },
);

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
