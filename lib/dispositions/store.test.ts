import { describe, expect, it } from "vitest";
import type { SaveDispositionInput } from "./store";
import { InMemoryDispositionStore } from "./store";

const LEAD = "11111111-1111-1111-1111-111111111111";

const input = (
  over: Partial<SaveDispositionInput> = {},
): SaveDispositionInput => ({
  leadId: LEAD,
  profileId: null,
  batchId: "22222222-2222-2222-2222-222222222222",
  lineKey: "k1",
  merchantKey: "screwfix",
  category: "tools_and_equipment",
  workUsePercent: 100,
  exclusionReason: null,
  decidedBy: "bulk",
  ruleVersion: "3.3",
  ...over,
});

describe("InMemoryDispositionStore", () => {
  it("refuses transaction batches from different revision drafts atomically", async () => {
    const store = new InMemoryDispositionStore();
    expect(
      await store.saveDispositions([
        input({ returnRevisionId: "a" }),
        input({ lineKey: "k2", returnRevisionId: "b" }),
      ]),
    ).toBe(false);
    expect(await store.listDispositions(LEAD)).toEqual(new Map());
  });
  it("returns an EMPTY map for a lead that has decided nothing, never null", async () => {
    const store = new InMemoryDispositionStore();
    const got = await store.listDispositions(LEAD);
    expect(got).not.toBeNull();
    expect(got?.size).toBe(0);
  });

  it("keys the current decision by line, so the ledger can resolve one line", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input()]);
    const got = await store.listDispositions(LEAD);
    expect(got?.get("k1")?.category).toBe("tools_and_equipment");
  });

  it("lets a LATER single-line edit beat an earlier bulk answer", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input({ decidedBy: "bulk" })]);
    // NOTE: the brief's test literal used "customer_declined", which is not a
    // member of the real ExclusionReason union
    // (lib/expense-form/exclusion-reason.ts). "declined" is the real value
    // with the same meaning here (the customer's own choice to exclude the
    // line) and keeps the test's intent unchanged.
    await store.saveDispositions([
      input({
        decidedBy: "line",
        category: null,
        exclusionReason: "declined",
      }),
    ]);
    const got = await store.listDispositions(LEAD);
    expect(got?.get("k1")?.category).toBeNull();
    expect(got?.get("k1")?.decidedBy).toBe("line");
  });

  it("does not let one lead read another's decisions", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([input()]);
    const other = await store.listDispositions(
      "99999999-9999-9999-9999-999999999999",
    );
    expect(other?.size).toBe(0);
  });

  it("writes a whole group atomically, so a half-landed bulk answer is impossible", async () => {
    const store = new InMemoryDispositionStore();
    await store.saveDispositions([
      input({ lineKey: "k1" }),
      input({ lineKey: "k2" }),
      input({ lineKey: "k3" }),
    ]);
    const got = await store.listDispositions(LEAD);
    expect([...(got?.keys() ?? [])].sort()).toEqual(["k1", "k2", "k3"]);
  });

  it("returns the append-only revision with the exact decisions it read", async () => {
    const store = new InMemoryDispositionStore();
    expect(await store.dispositionSnapshot(LEAD)).toEqual({
      dispositions: new Map(),
      revision: 0,
    });

    await store.saveDispositions([
      input({ lineKey: "k1" }),
      input({ lineKey: "k2" }),
    ]);

    const snapshot = await store.dispositionSnapshot(LEAD);
    expect(snapshot?.revision).toBe(2);
    expect([...(snapshot?.dispositions.keys() ?? [])].sort()).toEqual([
      "k1",
      "k2",
    ]);
  });
});
