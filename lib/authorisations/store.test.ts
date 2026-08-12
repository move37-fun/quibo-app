import { describe, expect, it } from "vitest";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import {
  createInMemoryAuthorisationStore,
  type SaveAuthorisationInput,
} from "./store";

const result = { status: "final" } as unknown as RecomputeResult;
const confirmed: readonly ConfirmedClaim[] = [];

function input(over: Partial<SaveAuthorisationInput> = {}) {
  return {
    leadId: "lead-1",
    profileId: "profile-1",
    taxYear: "2025/26",
    box20Pounds: 5_000,
    result,
    confirmed,
    secondCheckSignedOff: false,
    ...over,
  };
}

describe("in-memory authorisation store", () => {
  it("returns null for a case that has never been authorised", async () => {
    const store = createInMemoryAuthorisationStore();
    expect(await store.getLatestAuthorisation("lead-1", "2025/26")).toBeNull();
  });

  it("round-trips the authorised figure", async () => {
    const store = createInMemoryAuthorisationStore();
    expect(await store.saveAuthorisation(input())).toBe(true);

    const latest = await store.getLatestAuthorisation("lead-1", "2025/26");
    expect(latest?.box20Pounds).toBe(5_000);
    expect(latest?.authorisedAt).toBeTruthy();
  });

  it("keys on the TAX YEAR as well as the lead", async () => {
    const store = createInMemoryAuthorisationStore();
    await store.saveAuthorisation(input());

    // A case is a (lead, tax year) pair — a subbie can claim several years
    // back, and authorising one must not mark the others as done.
    expect(await store.getLatestAuthorisation("lead-1", "2024/25")).toBeNull();
  });

  it("returns the NEWEST authorisation when a case has more than one", async () => {
    const store = createInMemoryAuthorisationStore();
    await store.saveAuthorisation(input({ box20Pounds: 4_000 }));
    await store.saveAuthorisation(input({ box20Pounds: 6_000 }));

    // Append order decides, not timestamp comparison: two saves in the same
    // millisecond are indistinguishable by `authorisedAt` alone. This is the
    // in-memory analogue of the Supabase path's `seq` tie-break.
    const latest = await store.getLatestAuthorisation("lead-1", "2025/26");
    expect(latest?.box20Pounds).toBe(6_000);
  });

  it("isolates leads from one another", async () => {
    const store = createInMemoryAuthorisationStore();
    await store.saveAuthorisation(input());
    expect(await store.getLatestAuthorisation("lead-2", "2025/26")).toBeNull();
  });
});
