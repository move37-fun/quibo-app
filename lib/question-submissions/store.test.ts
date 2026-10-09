import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseDispositionStore } from "@/lib/dispositions/submission-store";
import { SupabaseLiveQuestionStore } from "@/lib/live-questions/submission-store";
import { readSubmissions } from "./store";

type RawRow = Record<string, unknown>;

function row(seq: number, entries: unknown[], leadId = "lead-1"): RawRow {
  return {
    id: `submission-${seq}`,
    seq,
    lead_id: leadId,
    profile_id: null,
    tax_year: "2025/26",
    source: "questions",
    submitted_at: `2026-10-0${seq}T10:00:00.000Z`,
    payload: { version: 1, entries },
  };
}

function fakeClient(
  submissions: RawRow[],
  inserted: RawRow[] = [],
  options: {
    failRead?: boolean;
    vehicles?: RawRow[];
    leads?: RawRow[];
    onEq?: (table: string, column: string, value: string) => void;
  } = {},
): SupabaseClient {
  return {
    from: (table: string) => {
      const data =
        table === "question_submissions"
          ? submissions
          : table === "vehicles"
            ? (options.vehicles ?? [])
            : (options.leads ?? []);
      const result = Object.assign(
        Promise.resolve({
          data,
          error:
            options.failRead && table === "question_submissions"
              ? { message: "offline" }
              : null,
        }),
        {
          select: () => result,
          eq: (column: string, value: string) => {
            options.onEq?.(table, column, value);
            return result;
          },
          order: () => result,
          range: (start: number, end: number) =>
            Promise.resolve({
              data: data.slice(start, end + 1),
              error:
                options.failRead && table === "question_submissions"
                  ? { message: "offline" }
                  : null,
            }),
          insert: async (value: RawRow) => {
            inserted.push(value);
            return { error: null };
          },
        },
      );
      return result;
    },
    rpc: async (_name: string, _args: unknown) => ({
      data: "vehicle-1",
      error: null,
    }),
  } as unknown as SupabaseClient;
}

describe("question submission projections", () => {
  it("writes answer and transaction evidence under one paid revision selector", async () => {
    const inserted: RawRow[] = [];
    const store = new SupabaseLiveQuestionStore(fakeClient([], inserted));
    const saved = await store.saveAnswersWithDispositions(
      [
        {
          leadId: "lead-1",
          profileId: null,
          taxYear: "2025/26",
          returnRevisionId: "draft",
          answer: {
            questionId: "use_of_home_hours",
            kind: "use_of_home_hours",
            hoursPerMonth: 8,
          },
        },
      ],
      [
        {
          leadId: "lead-1",
          profileId: null,
          batchId: "batch",
          returnRevisionId: "draft",
          lineKey: "line",
          merchantKey: "merchant",
          category: "materials",
          workUsePercent: 100,
          exclusionReason: null,
          decidedBy: "line",
          ruleVersion: "3.3",
        },
      ],
    );
    expect(saved).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      return_revision_id: "draft",
      payload: { entries: [{ type: "answer" }, { type: "disposition" }] },
    });
  });
  it("keeps corrections in history and resolves the latest answer and scope", async () => {
    const client = fakeClient([
      row(1, [
        {
          type: "answer",
          questionId: "q-1",
          answer: {
            questionId: "q-1",
            kind: "use_of_home_hours",
            hoursPerMonth: 8,
          },
          scopeDigest: "old",
        },
      ]),
      row(2, [
        {
          type: "answer",
          questionId: "q-1",
          answer: {
            questionId: "q-1",
            kind: "use_of_home_hours",
            hoursPerMonth: 12,
          },
          scopeDigest: "new",
        },
      ]),
    ]);
    const history = await readSubmissions(client, "lead-1");
    expect(history).toHaveLength(2);
    const store = new SupabaseLiveQuestionStore(client);
    expect(await store.listAnswers("lead-1")).toEqual([
      { questionId: "q-1", kind: "use_of_home_hours", hoursPerMonth: 12 },
    ]);
    expect((await store.listAnswerScopes("lead-1"))?.get("q-1")).toBe("new");
  });

  it("keeps a clear in history while removing the current answer", async () => {
    const client = fakeClient([
      row(1, [
        {
          type: "answer",
          questionId: "q-1",
          answer: {
            questionId: "q-1",
            kind: "use_of_home_hours",
            hoursPerMonth: 8,
          },
          scopeDigest: "first",
        },
      ]),
      row(2, [{ type: "clear", target: "answer", questionId: "q-1" }]),
    ]);
    const store = new SupabaseLiveQuestionStore(client);
    expect(await store.listAnswers("lead-1")).toEqual([]);
    expect((await store.listAnswerScopes("lead-1"))?.has("q-1")).toBe(false);
    expect(await readSubmissions(client, "lead-1")).toHaveLength(2);
  });

  it("writes a confirmation pair and every line effect in one insert", async () => {
    const inserted: RawRow[] = [];
    const store = new SupabaseLiveQuestionStore(fakeClient([], inserted));
    const base = {
      leadId: "lead-1",
      profileId: null,
      taxYear: "2025/26",
    };
    const ok = await store.saveAnswersWithDispositions(
      [
        {
          ...base,
          answer: {
            questionId: "confirm:shop",
            kind: "confirm_group",
            accepted: true,
            category: "materials",
          },
        },
        {
          ...base,
          answer: {
            questionId: "amount:shop",
            kind: "group_work_amount",
            merchantKey: "shop",
            workPence: 500,
          },
        },
      ],
      [
        {
          leadId: "lead-1",
          profileId: null,
          batchId: "batch-1",
          lineKey: "line-1",
          merchantKey: "shop",
          category: "materials",
          workUsePercent: 50,
          exclusionReason: null,
          decidedBy: "bulk",
          ruleVersion: "3.3",
        },
      ],
    );
    expect(ok).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(
      (inserted[0].payload as { entries: unknown[] }).entries,
    ).toHaveLength(3);
  });

  it("keeps the first vehicle method across later corrections", async () => {
    const store = new SupabaseLiveQuestionStore(
      fakeClient([
        row(1, [
          {
            type: "answer",
            questionId: "motor-1",
            answer: {
              questionId: "motor-1",
              kind: "motor_method",
              vehicleId: "vehicle-1",
              method: "mileage",
              businessMiles: 100,
            },
          },
        ]),
        row(2, [
          {
            type: "answer",
            questionId: "motor-1",
            answer: {
              questionId: "motor-1",
              kind: "motor_method",
              vehicleId: "vehicle-1",
              method: "actuals",
              businessMiles: null,
            },
          },
        ]),
      ]),
    );
    expect(
      await store.listMethodLocks({ kind: "lead", leadId: "lead-1" }),
    ).toEqual([
      {
        vehicleId: "vehicle-1",
        method: "mileage",
        firstTaxYear: "2025/26",
        chosenAt: "2026-10-01T10:00:00.000Z",
      },
    ]);
  });

  it("projects vehicle details from JSON, using the registry only for ownership", async () => {
    const store = new SupabaseLiveQuestionStore(
      fakeClient(
        [
          row(1, [
            {
              type: "vehicle",
              vehicleId: "vehicle-1",
              label: "White van",
              kind: "van",
            },
          ]),
        ],
        [],
        { vehicles: [{ id: "vehicle-1", created_lead_id: "lead-1" }] },
      ),
    );
    expect(
      await store.listVehicles({ kind: "lead", leadId: "lead-1" }),
    ).toEqual([{ id: "vehicle-1", label: "White van", kind: "van" }]);
  });

  it("still lists a lead's vehicle after verified adoption moves registry ownership", async () => {
    const filters: string[] = [];
    const store = new SupabaseLiveQuestionStore(
      fakeClient(
        [
          row(1, [
            {
              type: "vehicle",
              vehicleId: "vehicle-1",
              label: "White van",
              kind: "van",
            },
          ]),
        ],
        [],
        {
          vehicles: [
            {
              id: "vehicle-1",
              created_lead_id: "lead-1",
              profile_id: "profile-1",
              lead_id: null,
            },
          ],
          onEq: (table, column, value) => {
            if (table === "vehicles") filters.push(`${column}:${value}`);
          },
        },
      ),
    );
    expect(
      await store.listVehicles({ kind: "lead", leadId: "lead-1" }),
    ).toHaveLength(1);
    expect(filters).toEqual(["created_lead_id:lead-1"]);
  });

  it("keeps a later individual payment correction and its revision", async () => {
    const store = new SupabaseDispositionStore(
      fakeClient([
        row(1, [
          {
            type: "disposition",
            lineKey: "line-1",
            batchId: "batch-1",
            merchantKey: "shop",
            category: "materials",
            workUsePercent: 100,
            exclusionReason: null,
            decidedBy: "bulk",
            ruleVersion: "3.3",
          },
        ]),
        row(2, [
          {
            type: "disposition",
            lineKey: "line-1",
            batchId: "batch-1",
            merchantKey: "shop",
            category: null,
            workUsePercent: 0,
            exclusionReason: "declined",
            decidedBy: "line",
            ruleVersion: "3.3",
          },
        ]),
      ]),
    );
    const snapshot = await store.dispositionSnapshot("lead-1");
    expect(snapshot?.revision).toBe(2);
    expect(snapshot?.dispositions.get("line-1")?.category).toBeNull();
    expect(snapshot?.dispositions.get("line-1")?.decidedBy).toBe("line");
  });

  it("refuses an unavailable read instead of treating it as no decisions", async () => {
    const client = fakeClient([], [], { failRead: true });
    expect(
      await new SupabaseDispositionStore(client).dispositionSnapshot("lead-1"),
    ).toBeNull();
    expect(
      await new SupabaseLiveQuestionStore(client).listAnswerScopes("lead-1"),
    ).toBeNull();
  });
});
