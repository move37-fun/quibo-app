import { beforeEach, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/contact/store", () => ({ getContactStore: () => ({ save }) }));

import { POST } from "./route";

beforeEach(() => save.mockReset().mockResolvedValue({ ok: true, id: "saved" }));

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
