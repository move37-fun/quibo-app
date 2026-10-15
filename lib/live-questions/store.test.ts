import { describe, expect, it } from "vitest";
import type { LiveQuestionStore, SaveAnswerInput } from "./store";
import { createInMemoryLiveQuestionStore } from "./store";

/**
 * `listAnswerScopes` returns `null` for a FAILED READ (see its own doc: an
 * empty map would read as "every answer in scope"). Every case below expects a
 * real map, so this narrows and fails loudly rather than each test carrying a
 * non-null assertion that would quietly hide the null path.
 */
async function scopesOrThrow(
  store: LiveQuestionStore,
  leadId: string,
): Promise<ReadonlyMap<string, string | null>> {
  const scopes = await store.listAnswerScopes(leadId);
  if (scopes === null) throw new Error("expected a scopes map, got null");
  return scopes;
}

describe("the in-memory store", () => {
  it("refuses a batch mixing revision selectors without saving either answer", async () => {
    const store = createInMemoryLiveQuestionStore();
    const first: SaveAnswerInput = {
      leadId: "lead",
      profileId: null,
      taxYear: "2025/26",
      returnRevisionId: "draft-a",
      answer: {
        questionId: "home",
        kind: "use_of_home_hours",
        hoursPerMonth: 8,
      },
    };
    expect(
      await store.saveAnswers([
        first,
        {
          ...first,
          returnRevisionId: "draft-b",
          answer: { ...first.answer, questionId: "other" },
        },
      ]),
    ).toBe(false);
    expect(await store.listAnswers("lead")).toEqual([]);
  });
  it("returns only the latest answer per question", async () => {
    // Append-only storage means re-answering adds a row. Anything that reads
    // ALL rows would apply a superseded answer alongside the current one.
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });
    const answers = await store.listAnswers("lead-1");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ category: "tools_and_equipment" });
  });

  it("keeps answers to different questions, and different leads, separate", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "cash_withdrawal:acme",
        kind: "cash_withdrawal",
        category: "materials",
        spentPence: 500,
      },
    });
    await store.saveAnswer({
      leadId: "lead-2",
      profileId: "p-2",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });

    const lead1Answers = await store.listAnswers("lead-1");
    expect(lead1Answers).toHaveLength(2);

    const lead2Answers = await store.listAnswers("lead-2");
    expect(lead2Answers).toHaveLength(1);
  });

  it("returns an empty array for a lead with no answers", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(await store.listAnswers("lead-none")).toEqual([]);
  });

  it("returns no locks for a profile that has never chosen", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(
      await store.listMethodLocks({ kind: "profile", profileId: "p-none" }),
    ).toEqual([]);
  });

  it("returns the FIRST-chosen method lock per vehicle, not the latest", async () => {
    // The lock is that vehicle's original choice; a subbie switching methods
    // must not be able to silently override it by writing a later row.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-van",
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    );
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-van",
        method: "actuals",
        chosenAt: "2026-06-01T00:00:00.000Z",
        firstTaxYear: "2026/27",
      },
    );

    expect(
      await store.listMethodLocks({ kind: "profile", profileId: "p-1" }),
    ).toEqual([
      {
        vehicleId: "veh-van",
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    ]);
  });

  it("keeps a lock PER VEHICLE — one van on mileage, another on actuals", async () => {
    // THE POINT OF THE RE-KEY. Under the per-person lock the second vehicle's
    // choice was swallowed by the first, so a two-van subbie could not be
    // represented at all. gov.uk: "You do not have to use flat rates for all
    // your vehicles."
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-van",
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    );
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-car",
        method: "actuals",
        chosenAt: "2025-06-02T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    );

    const locks = await store.listMethodLocks({
      kind: "profile",
      profileId: "p-1",
    });
    expect(locks).toHaveLength(2);
    expect(locks).toContainEqual(
      expect.objectContaining({ vehicleId: "veh-van", method: "mileage" }),
    );
    expect(locks).toContainEqual(
      expect.objectContaining({ vehicleId: "veh-car", method: "actuals" }),
    );
  });

  it("returns the earliest-chosenAt lock even when rows are saved OUT of chronological order", async () => {
    // chosenAt is caller-supplied (a backfill, a retried request, an import
    // script can save it out of order) — unlike answeredAt above, which this
    // stub stamps itself at push time. Push order therefore cannot be trusted
    // as a stand-in for chosenAt order; this pins that the earliest chosenAt
    // wins regardless of which row was saved first.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-van",
        method: "actuals",
        chosenAt: "2026-06-01T00:00:00.000Z", // pushed FIRST, chosen LATER
        firstTaxYear: "2026/27",
      },
    );
    await store.saveMethodLock(
      { kind: "profile", profileId: "p-1" },
      {
        vehicleId: "veh-van",
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z", // pushed SECOND, chosen EARLIER
        firstTaxYear: "2025/26",
      },
    );

    expect(
      await store.listMethodLocks({ kind: "profile", profileId: "p-1" }),
    ).toEqual([
      expect.objectContaining({ method: "mileage", firstTaxYear: "2025/26" }),
    ]);
  });

  it("mints a server-side id for each vehicle and lists them per profile", async () => {
    // The id is what the method lock is keyed on, so it is never accepted from
    // a request body — see LiveQuestionStore.createVehicle.
    const store = createInMemoryLiveQuestionStore();
    const van = await store.createVehicle(
      { kind: "profile", profileId: "p-1" },
      "White Transit",
      "van",
    );
    await store.createVehicle(
      { kind: "profile", profileId: "p-2" },
      "Someone else's car",
      "car",
    );

    expect(van?.id).toBeTruthy();
    expect(
      await store.listVehicles({ kind: "profile", profileId: "p-1" }),
    ).toEqual([{ id: van?.id, label: "White Transit", kind: "van" }]);
  });

  // The kind decides whether HMRC's car-and-van mileage table may be applied at
  // all, so it has to survive the round trip rather than being defaulted on read.
  it("keeps a motorcycle's kind through create and list", async () => {
    const store = createInMemoryLiveQuestionStore();
    const bike = await store.createVehicle(
      { kind: "profile", profileId: "p-1" },
      "Honda",
      "motorcycle",
    );

    expect(bike?.kind).toBe("motorcycle");
    expect(
      await store.listVehicles({ kind: "profile", profileId: "p-1" }),
    ).toEqual([{ id: bike?.id, label: "Honda", kind: "motorcycle" }]);
  });

  describe("saveAnswer — scope columns", () => {
    // No public read surface exposes scope yet (listAnswers returns only the
    // Answer union, never the row's metadata) — a later task adds the re-ask
    // check that consumes it. These reach into the stub's private `answers`
    // array to pin that the fields are actually RETAINED rather than
    // silently dropped, since "must round-trip them" has nothing else to
    // assert against yet.
    const baseInput: SaveAnswerInput = {
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "confirm_group:acme",
        kind: "confirm_group",
        accepted: true,
        category: "materials",
      },
    };

    it("round-trips scopeDigest, scopeLineCount and ruleVersion", async () => {
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswer({
        ...baseInput,
        scopeDigest: "digest-abc",
        scopeLineCount: 4,
        ruleVersion: "3.3",
      });

      const stored = (store as unknown as { answers: SaveAnswerInput[] })
        .answers[0];
      expect(stored.scopeDigest).toBe("digest-abc");
      expect(stored.scopeLineCount).toBe(4);
      expect(stored.ruleVersion).toBe("3.3");
    });

    it("stores no scope as null — not an empty string, not undefined", async () => {
      // An empty string compares unequal to every future digest and re-asks
      // forever, the same symptom as the defect this column exists to close,
      // from a different cause; `undefined` (an omitted key) would be
      // ambiguous with "this build predates the field" in a way `null`
      // deliberately is not.
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswer(baseInput);

      const stored = (store as unknown as { answers: SaveAnswerInput[] })
        .answers[0];
      expect(stored.scopeDigest).toBeNull();
      expect(stored.scopeDigest).not.toBe("");
      expect(stored.scopeLineCount).toBeNull();
      expect(stored.ruleVersion).toBeNull();
    });
  });

  describe("listAnswerScopes — task 16, the read side of the scope defect", () => {
    // Nothing read `scope_digest` back until this method existed, so
    // `scopeStillCovers` (lib/expense-form/scope.ts) had no caller and the
    // re-ask this whole mechanism exists for could never fire. These pin that
    // the scope now comes back keyed by question id, and that a NULL scope is
    // reported as present-but-null rather than collapsed into "no answer".
    it("returns the recorded scope of each answer, keyed by question id", async () => {
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswer({
        leadId: "lead-1",
        profileId: "prof-1",
        taxYear: "2025/26",
        answer: {
          questionId: "confirm_group:travis perkins",
          kind: "confirm_group",
          accepted: true,
          category: "materials",
        },
        scopeDigest: "abc123",
        scopeLineCount: 22,
        ruleVersion: "3.3",
      });

      const scopes = await scopesOrThrow(store, "lead-1");
      expect(scopes.get("confirm_group:travis perkins")).toBe("abc123");
    });

    it("reports a null scope for an answer saved without one", async () => {
      // ⚠️ NULL means the answer predates the scope columns. It must come back
      // as null rather than absent, because null RE-ASKS while absent means
      // "no answer at all" — collapsing the two would silently keep the
      // widening defect for every pre-existing row.
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswer({
        leadId: "lead-1",
        profileId: "prof-1",
        taxYear: "2025/26",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 1,
          cisDeductedPence: 0,
        },
      });

      const scopes = await scopesOrThrow(store, "lead-1");
      expect(scopes.has("turnover_declared")).toBe(true);
      expect(scopes.get("turnover_declared")).toBeNull();
    });

    it("returns an empty map for a lead with no answers", async () => {
      const store = createInMemoryLiveQuestionStore();
      const scopes = await scopesOrThrow(store, "lead-none");
      expect(scopes.size).toBe(0);
    });

    it("returns only the LATEST row's scope per question, agreeing with listAnswers", async () => {
      // A re-answer writes a new append-only row with its OWN scope. If this
      // disagreed with listAnswers about which row is current, an answer could
      // be applied from one row while a stale scope from an earlier row
      // decided whether it still counts.
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswer({
        leadId: "lead-1",
        profileId: "prof-1",
        taxYear: "2025/26",
        answer: {
          questionId: "confirm_group:acme",
          kind: "confirm_group",
          accepted: true,
          category: "materials",
        },
        scopeDigest: "old-digest",
      });
      await store.saveAnswer({
        leadId: "lead-1",
        profileId: "prof-1",
        taxYear: "2025/26",
        answer: {
          questionId: "confirm_group:acme",
          kind: "confirm_group",
          accepted: true,
          category: "tools_and_equipment",
        },
        scopeDigest: "new-digest",
      });

      const scopes = await scopesOrThrow(store, "lead-1");
      expect(scopes.get("confirm_group:acme")).toBe("new-digest");
    });
  });

  describe("saveAnswers — the atomic batch insert", () => {
    // The confirm+amount pair behind "Some for work": if these landed as two
    // sequential saveAnswer calls, a crash between them would leave a
    // `confirm{accepted:true}` with no `group_work_amount`, which reads back
    // as "All for work" — an over-claim of the group's FULL total. This pins
    // that a batch lands as one unit against the in-memory store.
    const confirmInput: SaveAnswerInput = {
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "confirm_batch:acme",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      },
      scopeDigest: "digest-abc",
      scopeLineCount: 3,
      ruleVersion: "3.3",
    };
    const amountInput: SaveAnswerInput = {
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "group_work_amount:acme",
        kind: "group_work_amount",
        merchantKey: "acme",
        workPence: 5000,
      },
      scopeDigest: "digest-abc",
      scopeLineCount: 3,
      ruleVersion: "3.3",
    };

    it("inserts every row of a batch together", async () => {
      const store = createInMemoryLiveQuestionStore();
      const ok = await store.saveAnswers([confirmInput, amountInput]);
      expect(ok).toBe(true);
      expect(await store.listAnswers("lead-1")).toHaveLength(2);
    });

    it("persists the scope fields on every row of the batch, matching saveAnswer", async () => {
      const store = createInMemoryLiveQuestionStore();
      await store.saveAnswers([confirmInput, amountInput]);

      const stored = (store as unknown as { answers: SaveAnswerInput[] })
        .answers;
      expect(stored).toHaveLength(2);
      for (const row of stored) {
        expect(row.scopeDigest).toBe("digest-abc");
        expect(row.scopeLineCount).toBe(3);
        expect(row.ruleVersion).toBe("3.3");
      }
    });

    it("builds every row before writing any of them — no partial state is observable mid-batch", async () => {
      // There is no failure-injection point on the in-memory stub (nothing in
      // it can reject a row), so this pins the STRUCTURAL guarantee directly:
      // a batch of 5 lands as exactly 5, never fewer, in one synchronous call
      // with no await between building the rows and splicing them in.
      const store = createInMemoryLiveQuestionStore();
      const batch = Array.from({ length: 5 }, (_, i) => ({
        ...confirmInput,
        answer: {
          ...confirmInput.answer,
          questionId: `confirm_batch:merchant-${i}`,
        },
      }));
      const ok = await store.saveAnswers(batch);
      expect(ok).toBe(true);
      expect(await store.listAnswers("lead-1")).toHaveLength(5);
    });
  });
});

describe("the in-memory store — lead-scoped artefacts", () => {
  const LEAD = { kind: "lead", leadId: "lead-1" } as const;
  const PROFILE = { kind: "profile", profileId: "p-1" } as const;
  const OTHER = { kind: "profile", profileId: "p-other" } as const;

  it("reads and writes vehicles owned by a lead", async () => {
    const store = createInMemoryLiveQuestionStore();
    const van = await store.createVehicle(LEAD, "White Transit", "van");

    expect(await store.listVehicles(LEAD)).toEqual([
      { id: van?.id, label: "White Transit", kind: "van" },
    ]);
  });

  it("keeps a lead's vehicles INVISIBLE to a profile that has not adopted it", async () => {
    // ⛔ The containment property the whole design rests on. A token-holder's
    // declarations must never appear on anyone's profile until adoption.
    const store = createInMemoryLiveQuestionStore();
    await store.createVehicle(LEAD, "White Transit", "van");

    expect(await store.listVehicles(OTHER)).toEqual([]);
    expect(await store.listVehicles(PROFILE)).toEqual([]);
  });

  it("scopes method locks to their owner in both directions", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(LEAD, {
      vehicleId: "veh-1",
      method: "mileage",
      firstTaxYear: "2025/26",
      chosenAt: "2026-09-10T10:00:00.000Z",
    });

    expect(await store.listMethodLocks(LEAD)).toHaveLength(1);
    expect(await store.listMethodLocks(PROFILE)).toEqual([]);
  });
});

describe("promoteLeadArtefacts", () => {
  const LEAD_ID = "lead-1";
  const PROFILE_ID = "p-1";
  const LEAD = { kind: "lead", leadId: LEAD_ID } as const;
  const PROFILE = { kind: "profile", profileId: PROFILE_ID } as const;

  it("MOVES lead-scoped vehicles onto the adopting profile", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.createVehicle(LEAD, "White Transit", "van");

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    expect(await store.listVehicles(PROFILE)).toHaveLength(1);
    // Moved, not copied — a vehicle visible under both owners would be listed
    // twice on the roster and asked about twice.
    expect(await store.listVehicles(LEAD)).toEqual([]);
  });

  it("COPIES the method lock, keeping the original chosenAt", async () => {
    // ⚠️ Copied rather than moved because expense_method_locks is append-only
    // at the database level (UPDATE raises), so the Supabase path cannot move
    // one either. The original timestamp is what keeps the earliest-per-vehicle
    // reduction returning the choice actually made first.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(LEAD, {
      vehicleId: "veh-1",
      method: "mileage",
      firstTaxYear: "2025/26",
      chosenAt: "2026-09-10T10:00:00.000Z",
    });

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    expect(await store.listMethodLocks(PROFILE)).toEqual([
      {
        vehicleId: "veh-1",
        method: "mileage",
        firstTaxYear: "2025/26",
        chosenAt: "2026-09-10T10:00:00.000Z",
      },
    ]);
    // The lead-scoped row stays as history rather than being deleted.
    expect(await store.listMethodLocks(LEAD)).toHaveLength(1);
  });

  it("NEVER overwrites a lock the profile already holds", async () => {
    // ⛔ A lock is PERMANENT EVIDENCE of a regulated choice, and the profile's
    // own is the verified, better-attested claim. Promotion discards the
    // lead-scoped one rather than replacing it.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock(PROFILE, {
      vehicleId: "veh-1",
      method: "mileage",
      firstTaxYear: "2024/25",
      chosenAt: "2025-06-01T10:00:00.000Z",
    });
    await store.saveMethodLock(LEAD, {
      vehicleId: "veh-1",
      method: "actuals",
      firstTaxYear: "2025/26",
      chosenAt: "2026-09-10T10:00:00.000Z",
    });

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    const locks = await store.listMethodLocks(PROFILE);
    expect(locks).toHaveLength(1);
    expect(locks[0].method).toBe("mileage");
  });

  it("is idempotent — running twice changes nothing", async () => {
    // It runs on EVERY load of an adopted case (there is no "adopted" flag to
    // consult), so a second run duplicating a vehicle or a lock would corrupt
    // the roster within one session.
    const store = createInMemoryLiveQuestionStore();
    await store.createVehicle(LEAD, "White Transit", "van");
    await store.saveMethodLock(LEAD, {
      vehicleId: "veh-1",
      method: "mileage",
      firstTaxYear: "2025/26",
      chosenAt: "2026-09-10T10:00:00.000Z",
    });

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);
    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    expect(await store.listVehicles(PROFILE)).toHaveLength(1);
    expect(await store.listMethodLocks(PROFILE)).toHaveLength(1);
  });

  it("touches nothing when the lead has no artefacts", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.createVehicle(PROFILE, "Existing van", "van");

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    expect(await store.listVehicles(PROFILE)).toHaveLength(1);
  });

  it("promotes ONLY the named lead's artefacts", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.createVehicle(LEAD, "Mine", "van");
    await store.createVehicle(
      { kind: "lead", leadId: "lead-2" },
      "Theirs",
      "car",
    );

    await store.promoteLeadArtefacts(LEAD_ID, PROFILE_ID);

    expect(await store.listVehicles(PROFILE)).toEqual([
      { id: expect.any(String), label: "Mine", kind: "van" },
    ]);
    expect(
      await store.listVehicles({ kind: "lead", leadId: "lead-2" }),
    ).toHaveLength(1);
  });
});

/**
 * `live_question_answers.profile_id` is nullable so a token-given answer can be
 * stored honestly — nobody's identity was proved, so nobody is attributable.
 */
describe("saveAnswer — an answer with no attributable profile", () => {
  it("stores a null profileId", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: null,
      taxYear: "2025/26",
      answer: {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
    });

    // It is still fully scoped — `leadId` has always been NOT NULL — so the
    // answer reads back exactly like any other.
    expect(await store.listAnswers("lead-1")).toHaveLength(1);
  });
});
