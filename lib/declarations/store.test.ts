import { describe, expect, it } from "vitest";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  allStatementsConfirmed,
  type DeclarationConfirmations,
  memoryDeclarationStore,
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
