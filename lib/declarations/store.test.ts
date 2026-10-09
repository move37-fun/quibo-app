import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  allStatementsConfirmed,
  type DeclarationConfirmations,
  memoryDeclarationStore,
  SupabaseDeclarationStore,
} from "./store";

/** All four statements confirmed. */
const allTrue = (): DeclarationConfirmations =>
  Object.fromEntries(
    DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
  ) as DeclarationConfirmations;

describe("allStatementsConfirmed", () => {
  it("is true only when every statement is confirmed", () => {
    expect(allStatementsConfirmed(allTrue())).toBe(true);
  });

  it("is false if any single statement is unconfirmed", () => {
    for (const id of DECLARATION_STATEMENT_IDS) {
      expect(allStatementsConfirmed({ ...allTrue(), [id]: false })).toBe(false);
    }
  });
});

describe("memoryDeclarationStore.save", () => {
  it("does not reuse the original declaration or another draft's evidence", async () => {
    expect(typeof memoryDeclarationStore.currentForRevision).toBe("function");
    const base = {
      leadId: "revision-lead",
      confirmations: allTrue(),
      declarationVersion: DECLARATION_VERSION,
      declaredAt: new Date().toISOString(),
    };
    await memoryDeclarationStore.save(base);
    expect(
      await memoryDeclarationStore.currentForRevision("draft-a", "digest"),
    ).toBeNull();
    const saved = await memoryDeclarationStore.save({
      ...base,
      revisionId: "draft-a",
      figureDigest: "a".repeat(64),
    });
    expect(
      await memoryDeclarationStore.currentForRevision(
        "draft-a",
        "a".repeat(64),
      ),
    ).toMatchObject({ id: saved.id });
    expect(
      await memoryDeclarationStore.currentForRevision(
        "draft-b",
        "a".repeat(64),
      ),
    ).toBeNull();
    expect(
      await memoryDeclarationStore.currentForRevision(
        "draft-a",
        "b".repeat(64),
      ),
    ).toBeNull();
  });
  it("rejects when not all statements are confirmed (no partial gate)", async () => {
    const [first] = DECLARATION_STATEMENT_IDS;
    const result = await memoryDeclarationStore.save({
      confirmations: { ...allTrue(), [first]: false },
      declarationVersion: DECLARATION_VERSION,
      declaredAt: "2026-07-01T10:00:00.000Z",
    });
    expect(result.ok).toBe(false);
    expect(result.id).toBeUndefined();
  });

  it("saves and returns an id when every statement is confirmed", async () => {
    const result = await memoryDeclarationStore.save({
      confirmations: allTrue(),
      declarationVersion: DECLARATION_VERSION,
      declaredAt: "2026-07-01T10:00:00.000Z",
      leadId: "lead_1",
      product: "plumber",
      source: "return-flow",
    });
    expect(result.ok).toBe(true);
    expect(result.id).toBeTruthy();
  });
});

describe("payment consent evidence", () => {
  it("requires a complete declaration for this lead and the current wording", async () => {
    expect(
      await memoryDeclarationStore.hasCurrentForLead("unconfirmed-lead"),
    ).toBe(false);
    await memoryDeclarationStore.save({
      confirmations: allTrue(),
      declarationVersion: "old-wording",
      declaredAt: "2026-07-01T10:00:00.000Z",
      leadId: "consent-lead",
    });
    expect(await memoryDeclarationStore.hasCurrentForLead("consent-lead")).toBe(
      false,
    );
    await memoryDeclarationStore.save({
      confirmations: allTrue(),
      declarationVersion: DECLARATION_VERSION,
      declaredAt: "2026-10-08T10:00:00.000Z",
      leadId: "consent-lead",
    });
    expect(await memoryDeclarationStore.hasCurrentForLead("consent-lead")).toBe(
      true,
    );
    expect(await memoryDeclarationStore.hasCurrentForLead("other-lead")).toBe(
      false,
    );
  });
});

// Evaluate the emitted query against stored rows so missing predicates really
// accept wrong/partial evidence, rather than returning a canned success.
function databaseWith(
  row: Record<string, unknown> | null,
  unavailable = false,
) {
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    },
    limit: () => query,
    maybeSingle: async () => ({
      data:
        row && filters.every(([key, value]) => row[key] === value)
          ? { id: "decl-1" }
          : null,
      error: unavailable ? { message: "unavailable" } : null,
    }),
  };
  return new SupabaseDeclarationStore({
    from: (table: string) => {
      expect(table).toBe("return_declarations");
      return query;
    },
  } as unknown as SupabaseClient);
}

const STORED_CONSENT = {
  lead_id: "mine",
  declaration_version: DECLARATION_VERSION,
  confirm_accurate: true,
  confirm_personally_responsible: true,
  confirm_checked_income_expenses: true,
  confirm_nothing_omitted: true,
};

it("accepts complete current consent stored for the requested lead", async () => {
  expect(await databaseWith(STORED_CONSENT).hasCurrentForLead("mine")).toBe(
    true,
  );
});
it.each([
  { lead_id: "someone-else" },
  { declaration_version: "obsolete" },
  { confirm_accurate: false },
  { confirm_personally_responsible: false },
  { confirm_checked_income_expenses: false },
  { confirm_nothing_omitted: false },
])("rejects incomplete, stale or other-lead consent: %j", async (override) => {
  expect(
    await databaseWith({ ...STORED_CONSENT, ...override }).hasCurrentForLead(
      "mine",
    ),
  ).toBe(false);
});
it("stays closed when no evidence exists or the evidence query fails", async () => {
  expect(await databaseWith(null).hasCurrentForLead("mine")).toBe(false);
  expect(
    await databaseWith(STORED_CONSENT, true).hasCurrentForLead("mine"),
  ).toBe(false);
  const broken = new SupabaseDeclarationStore({
    from: () => {
      throw new Error("connection lost");
    },
  } as unknown as SupabaseClient);
  expect(await broken.hasCurrentForLead("mine")).toBe(false);
});
