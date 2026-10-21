import { beforeEach, expect, it, vi } from "vitest";
import { SupabaseReturnScopeStore } from "./store";

const input = {
  id: "11111111-1111-4111-8111-111111111111",
  leadId: "lead",
  authorizationId: "purchase",
  taxYear: "2025/26",
  profileId: null,
  actorKind: "token" as const,
  answer: "yes" as const,
  questionVersion: "1",
};
const row = {
  id: input.id,
  seq: 1,
  lead_id: "lead",
  authorization_id: "purchase",
  tax_year: "2025/26",
  answer: "yes",
  question_version: "1",
  submitted_at: "2026-10-21T12:00:00Z",
};
let insert: ReturnType<typeof vi.fn>;
let reads: { data: unknown; error: unknown }[];
let client: ConstructorParameters<typeof SupabaseReturnScopeStore>[0];
beforeEach(() => {
  reads = [];
  insert = vi.fn(() => chain({ data: row, error: null }));
  client = {
    from: () => ({ insert, select: () => chain(reads.shift()) }),
  } as unknown as typeof client;
});
function chain(result: unknown) {
  const query: Record<string, unknown> = {
    // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally awaitable.
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve(result).then(resolve),
  };
  for (const name of [
    "select",
    "eq",
    "order",
    "limit",
    "single",
    "maybeSingle",
  ])
    query[name] = () => query;
  return query;
}

it("appends a separate immutable record with server-owned question wording", async () => {
  expect(
    await new SupabaseReturnScopeStore(client).append(input),
  ).toMatchObject({ status: "saved", record: { answer: "yes" } });
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({
      id: input.id,
      lead_id: "lead",
      answer: "yes",
      question_id: "return.additional_pages",
      question_version: "1",
      prompt: expect.any(String),
      description: expect.any(String),
    }),
  );
  expect(insert.mock.calls[0][0]).not.toHaveProperty("submitted_at");
});

it("acknowledges a retry only when the original case, purchase and answer match", async () => {
  insert.mockImplementation(() =>
    chain({ data: null, error: { code: "23505" } }),
  );
  reads.push({ data: row, error: null });
  expect(
    (await new SupabaseReturnScopeStore(client).append(input)).status,
  ).toBe("saved");
  reads.push({ data: { ...row, answer: "no" }, error: null });
  expect(
    (await new SupabaseReturnScopeStore(client).append(input)).status,
  ).toBe("conflict");
  reads.push({ data: { ...row, lead_id: "foreign" }, error: null });
  expect(
    (await new SupabaseReturnScopeStore(client).append(input)).status,
  ).toBe("conflict");
});

it("does not claim success after a database outage", async () => {
  insert.mockImplementation(() =>
    chain({ data: null, error: { code: "42P01" } }),
  );
  expect(
    (await new SupabaseReturnScopeStore(client).append(input)).status,
  ).toBe("unavailable");
});
