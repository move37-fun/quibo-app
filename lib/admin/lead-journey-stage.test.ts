import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { loadLeadJourneyStages, stageFromEvidence } from "./lead-journey-stage";

it("uses the furthest visible stage reached by a visit or submitted work", () => {
  expect(stageFromEvidence([])).toBe("Estimate");
  expect(stageFromEvidence(["documents"])).toBe("Documents");
  expect(stageFromEvidence(["ai_review"])).toBe("Documents");
  expect(stageFromEvidence(["documents", "questions"])).toBe("Questions");
  expect(stageFromEvidence(["form", "questions"])).toBe("Form");
});

it("loads progress for only the displayed leads and uses both visits and artefacts", async () => {
  const rows: Record<string, unknown[]> = {
    events: [
      { lead_id: "a", payload: { station: "cis_documents" } },
      { lead_id: "b", payload: { station: "ai_review" } },
      { lead_id: "d", payload: { station: "form" } },
    ],
    documents: [],
    document_batches: [{ lead_id: "a" }],
    question_submissions: [{ lead_id: "c" }],
    return_declarations: [],
  };
  const filters: { table: string; column: string; values: string[] }[] = [];
  const client = {
    from(table: string) {
      const builder = {
        select: () => builder,
        in(column: string, values: string[]) {
          filters.push({ table, column, values });
          return builder;
        },
        eq: () => builder,
        is: () => builder,
        order: () => builder,
        range: async () => ({ data: rows[table], error: null }),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  expect(
    await loadLeadJourneyStages(["a", "b", "c", "d", "e"], client),
  ).toEqual(
    new Map([
      ["a", "Documents"],
      ["b", "Documents"],
      ["c", "Questions"],
      ["d", "Form"],
      ["e", "Estimate"],
    ]),
  );
  expect(filters).toHaveLength(5);
  expect(
    filters.every(
      (filter) => filter.column === "lead_id" && filter.values.length === 5,
    ),
  ).toBe(true);
});

it("shows unknown when a progress source cannot be read", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const client = {
    from: () => {
      const builder = {
        select: () => builder,
        in: () => builder,
        eq: () => builder,
        is: () => builder,
        order: () => builder,
        range: async () => ({ data: null, error: { message: "unavailable" } }),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  expect(await loadLeadJourneyStages(["a"], client)).toEqual(
    new Map([["a", null]]),
  );
  error.mockRestore();
});
