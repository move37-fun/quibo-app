import { describe, expect, it } from "vitest";
import type { BankStatementStore, BatchRow } from "@/lib/bank-statements/store";
import { hasPersistedBankStatements } from "./statement-presence";

function batch(
  id: string,
  sourceType: "bank" | "credit_card" | undefined,
): BatchRow {
  return {
    id,
    leadId: "lead-1",
    uploadedAt: "2026-09-18T10:00:00.000Z",
    files: [
      {
        name: `${id}.pdf`,
        type: "application/pdf",
        size: 100,
        path: `lead-1/${id}.pdf`,
        sourceType,
      },
    ],
  };
}

function store(
  rows: readonly BatchRow[] | null,
): Pick<BankStatementStore, "listBatchIdsForLead" | "getBatch"> {
  return {
    listBatchIdsForLead: async () => rows?.map((row) => row.id) ?? null,
    getBatch: async (id) => rows?.find((row) => row.id === id) ?? null,
  };
}

describe("hasPersistedBankStatements", () => {
  it("does not treat a credit-card-only batch as bank statements", async () => {
    await expect(
      hasPersistedBankStatements(
        store([batch("card", "credit_card")]),
        "lead-1",
      ),
    ).resolves.toBe(false);
  });

  it("recognises bank files, including legacy files without sourceType", async () => {
    await expect(
      hasPersistedBankStatements(store([batch("bank", "bank")]), "lead-1"),
    ).resolves.toBe(true);
    await expect(
      hasPersistedBankStatements(store([batch("legacy", undefined)]), "lead-1"),
    ).resolves.toBe(true);
  });

  it("fails closed when batch metadata cannot be read", async () => {
    await expect(
      hasPersistedBankStatements(store(null), "lead-1"),
    ).resolves.toBe(false);
  });
});
