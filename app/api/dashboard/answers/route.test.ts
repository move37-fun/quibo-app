import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one security property this route exists to enforce: `lead_id` in the
 * body is NEVER trusted directly. `findAdoptableCases` is mocked so the test
 * can prove the route re-derives ownership from the session's own email and
 * rejects any claimed leadId outside that re-derived set — see
 * lib/live-questions/adopt.ts's module doc on why that call site discipline
 * is "the only thing standing between this function and case enumeration".
 */
/**
 * The two go-live gates are read through getters so a single test can turn one
 * off — the route captures them at call time, not module load.
 */
const flags = vi.hoisted(() => ({
  customerDashboardEnabled: true,
  taxonomySignedOff: true,
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));
vi.mock("@/config/expense-categories", async (importOriginal) => {
  // The real taxonomy is kept: `expenseCategoryById` still has to reject an
  // invented category, which is the point of the validation tests below.
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

const state = vi.hoisted(() => ({
  profile: {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  } as {
    id: string;
    email: string | null;
    role: string;
    display_name: string | null;
    avatar_url: string | null;
  } | null,
  cases: [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ] as {
    leadId: string;
    taxYear: string | null;
    maskedName: string;
    capturedAt: string;
  }[],
  saveAnswerResult: true,
  saveMethodLockResult: true,
  locks: [] as {
    vehicleId: string;
    method: "mileage" | "actuals";
    chosenAt: string;
    firstTaxYear: string;
  }[],
  vehicles: [] as { id: string; label: string }[],
}));

/**
 * The route now gates on session AND assurance level. Whether the MFA half
 * refuses is a knob rather than derived from fake factors: the decision itself
 * is covered exhaustively in lib/auth/mfa-gate.test.ts, so all this file needs
 * to prove is that the route HONOURS a refusal.
 */
const mfaGateRefuses = vi.fn(() => false);
/**
 * A spy, not a bare stub, because two tests assert the gate is NOT reached —
 * the flag checks must 404 before any session is read, so the route never
 * confirms it exists while the flow is dark.
 */
const requireCustomerApiSession = vi.fn(async () => {
  if (!state.profile) return { status: "signed-out" };
  if (mfaGateRefuses()) {
    const { NextResponse } = await import("next/server");
    return {
      status: "mfa-required",
      response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
    };
  }
  return { status: "ok", profile: state.profile };
});
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: () => requireCustomerApiSession(),
}));

const findAdoptableCases = vi.fn(async (_email: string) => state.cases);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

const saveAnswer = vi.fn(async (_input: unknown) => state.saveAnswerResult);
const saveMethodLock = vi.fn(
  async (_profileId: string, _lock: unknown) => state.saveMethodLockResult,
);
const listMethodLocks = vi.fn(async (_profileId: string) => state.locks);
const listVehicles = vi.fn(async (_profileId: string) => state.vehicles);
const createVehicle = vi.fn(
  async (_profileId: string, label: string, kind: string) => ({
    id: `veh-new-${label.toLowerCase().replace(/\s+/g, "-")}`,
    label,
    kind,
  }),
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    saveAnswer: (input: unknown) => saveAnswer(input),
    saveMethodLock: (profileId: string, lock: unknown) =>
      saveMethodLock(profileId, lock),
    listAnswers: vi.fn(async () => []),
    listMethodLocks: (profileId: string) => listMethodLocks(profileId),
    listVehicles: (profileId: string) => listVehicles(profileId),
    // Forwards the KIND too. This wrapper names its arguments explicitly, so a
    // new one is silently dropped unless it is added here — which is what the
    // "never trusting the body" test caught when `kind` was introduced.
    createVehicle: (profileId: string, label: string, kind: string) =>
      createVehicle(profileId, label, kind),
  }),
}));

/** The vehicle this session's profile owns, for the ownership checks below. */
const OWNED_VEHICLE = {
  id: "veh-van",
  label: "White Transit",
  kind: "van",
} as const;

import { POST } from "./route";

function post(body: unknown): NextRequest {
  return new Request("http://localhost/api/dashboard/answers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const VALID_ANSWER = {
  questionId: "use_of_home_hours",
  kind: "use_of_home_hours",
  hoursPerMonth: 10,
};

beforeEach(() => {
  state.profile = {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  };
  state.cases = [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ];
  state.saveAnswerResult = true;
  state.saveMethodLockResult = true;
  state.locks = [];
  state.vehicles = [OWNED_VEHICLE];
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  requireCustomerApiSession.mockClear();
  findAdoptableCases.mockClear();
  saveAnswer.mockClear();
  saveMethodLock.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  createVehicle.mockClear();
});

describe("POST /api/dashboard/answers", () => {
  it("404s while the customer dashboard is dark, before reading the session", async () => {
    // Both /dashboard pages notFound() on this flag; this route is the only
    // write behind them. Without the gate, "the customer dashboard is off"
    // hid the screens while any signed-in user with a matching lead could
    // still write permanent, trigger-protected answer rows.
    flags.customerDashboardEnabled = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(404);
    expect(requireCustomerApiSession).not.toHaveBeenCalled();
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    // Spec §12: the flow refuses outright. This route mints the Confirmed
    // values every downstream claim is built from, so it must not keep minting
    // them against a taxonomy nobody has signed.
    flags.taxonomySignedOff = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(404);
    expect(requireCustomerApiSession).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("saves a valid answer against a case the session owns", async () => {
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledWith({
      leadId: "lead-1",
      profileId: "profile-1",
      taxYear: "2025/26",
      answer: VALID_ANSWER,
    });
  });

  it("re-derives ownership from the SESSION email, never a body field", async () => {
    await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
  });

  it("rejects a lead id the session does not own, and writes nothing", async () => {
    // The load-bearing case: the body CLAIMS a lead id outside the session's
    // own re-derived set. A body-supplied lead id reaching the store would let
    // any signed-in user write answers onto a stranger's tax case.
    const res = await POST(
      post({ leadId: "someone-elses-lead", answer: VALID_ANSWER }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects with a specific reason when the lead has no tax year on file, rather than defaulting", async () => {
    // Ruling from review: defaulting to the current tax year would silently
    // stamp it onto both the answer and (for motor_method) the method lock's
    // first_tax_year — the sole record of which year a mileage-vs-actuals
    // choice was locked for. taxYear is never shown in the UI, so a
    // misattribution would be invisible, and a subbie can legitimately be
    // claiming several years back. Same precedent as
    // app/api/prepared-return/route.ts: 400 rather than guess.
    state.cases = [
      { leadId: "lead-1", taxYear: null, maskedName: "J**", capturedAt: "x" },
    ];
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(400);
    const body = await res.json();
    // A DISTINCT reason from the ownership check's "not_found" — conflating
    // the two would hide this failure mode behind the security one.
    expect(body.error).toBe("lead_missing_tax_year");
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("also persists a method lock, keyed on the VEHICLE, when the answer is motor_method", async () => {
    const motorAnswer = {
      questionId: `motor_method:${OWNED_VEHICLE.id}`,
      kind: "motor_method",
      vehicleId: OWNED_VEHICLE.id,
      method: "mileage",
      businessMiles: 1200,
    };
    await POST(post({ leadId: "lead-1", answer: motorAnswer }));

    expect(saveMethodLock).toHaveBeenCalledTimes(1);
    const [profileId, lock] = saveMethodLock.mock.calls[0] as [
      string,
      { vehicleId: string; method: string; firstTaxYear: string },
    ];
    expect(profileId).toBe("profile-1");
    // The vehicle is what HMRC's rule turns on — a lock without it binds the
    // person, which is the rule Aaron superseded on 2026-08-10.
    expect(lock.vehicleId).toBe(OWNED_VEHICLE.id);
    expect(lock.method).toBe("mileage");
    expect(lock.firstTaxYear).toBe("2025/26");
  });

  it("REFUSES a method that contradicts the vehicle's existing lock", async () => {
    // gov.uk: "Once you use the flat rates for a vehicle, you must continue to
    // do so as long as you use that vehicle for your business."
    //
    // Under the per-person key this was enforced by SILENCE — the question was
    // simply never re-asked. It cannot be now: the method question is asked
    // every year to collect that year's mileage, so this route is the only
    // place the lock can bite. Without it the answer and the claim would
    // silently disagree — the claim right, the screen wrong.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "actuals",
          businessMiles: null,
        },
      }),
    );

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("method_locked");
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("ACCEPTS re-answering with the same method a vehicle is already locked to", async () => {
    // Re-answering is how this year's mileage is collected for a returning
    // subbie, so it must not 409 — the store keeps the earliest lock per
    // vehicle, making the extra row harmless.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 9_000,
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("REFUSES a vehicle id the session's profile does not own", async () => {
    // The same class of hole `leadId` is re-derived to close: without this,
    // knowing (or guessing) a vehicle id would let one customer record a
    // regulated method choice against a stranger's van.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "motor_method:veh-someone-else",
          kind: "motor_method",
          vehicleId: "veh-someone-else",
          method: "mileage",
          businessMiles: 1200,
        },
      }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("MINTS vehicle ids server-side for a roster answer, never trusting the body", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            {
              id: OWNED_VEHICLE.id,
              label: OWNED_VEHICLE.label,
              // Ignored by the route for an EXISTING vehicle (the stored kind
              // wins) — only needs to be a valid kind to pass validation.
              kind: "van",
            },
            { id: null, label: "Blue Astra", kind: "car" },
          ],
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(createVehicle).toHaveBeenCalledTimes(1);
    expect(createVehicle).toHaveBeenCalledWith(
      "profile-1",
      "Blue Astra",
      "car",
    );
    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: { id: string }[] } },
    ];
    // Every stored id is a real one — the null the client sent is gone.
    expect(saved.answer.vehicles.every((v) => typeof v.id === "string")).toBe(
      true,
    );
  });

  it("REFUSES a roster claiming a vehicle the profile does not own", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            { id: "veh-someone-else", label: "Not mine", kind: "van" },
          ],
        },
      }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // REFUSED, not defaulted. Defaulting an absent kind to car/van is exactly how
  // a motorcycle would land on the 45p rate without anyone choosing it.
  // "I didn't use a vehicle" — a real answer since the roster became
  // unconditional (2026-08-25), and the route used to 400 it. Refusing it here
  // is what would leave a subbie with no vehicle on a screen whose only button
  // is disabled. It cannot strand motor spend: buildQuestions offers the empty
  // answer only when there is none, and re-asks the roster if one turns up.
  it("ACCEPTS an empty roster as the no-vehicle answer", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [],
        },
      }),
    );

    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: unknown[] } },
    ];
    expect(saved.answer.vehicles).toEqual([]);
  });

  it("rejects a roster entry with no vehicle kind", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [{ id: null, label: "Blue Astra" }],
        },
      }),
    );

    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // The kind of an EXISTING vehicle comes from its stored row, so a body
  // claiming a motorcycle is a van cannot buy the car-and-van mileage rate.
  it("ignores a body that re-declares an owned vehicle's kind", async () => {
    await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            {
              id: OWNED_VEHICLE.id,
              label: OWNED_VEHICLE.label,
              kind: "motorcycle",
            },
          ],
        },
      }),
    );

    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: { kind: string }[] } },
    ];
    expect(saved.answer.vehicles[0].kind).toBe(OWNED_VEHICLE.kind);
  });

  it("writes no method lock for a non-motor answer", async () => {
    await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("rejects a body that isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/dashboard/answers", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects an answer missing its required fields for its own kind", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: { questionId: "x", kind: "apportionment" }, // no privateUsePercent
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a category that isn't one of the nine expense categories", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "place_unknown:x",
          kind: "place_unknown",
          category: "not_a_real_category",
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts a personal_spend answer left untouched (category: null means 'not a business cost')", async () => {
    // Unlike confirm_batch/confirm_group, `null` here is the EXPECTED answer —
    // the sweep's default, "leave it out" — not "no override". Regression test
    // for the missing switch case that 400ed every answer this screen posted.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:x",
          kind: "personal_spend",
          category: null,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("accepts a personal_spend answer with a real category (the customer rescues it as business)", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:x",
          kind: "personal_spend",
          category: "materials",
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("rejects a fractional Pence amount — this table is append-only, so a malformed figure can never be corrected", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cash_withdrawal:x",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 300.5,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a fractional or negative additionalPence the same way", async () => {
    // The other Pence field, and the one the missing-vehicle-costs screen
    // produces — `parseAmountToPence` reads "-50" and "(50)" as negatives.
    for (const additionalPence of [12.5, -500]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "missing_vehicle_costs",
            kind: "missing_vehicle_costs",
            additionalPence,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a private-use share above 100", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_private_use:${OWNED_VEHICLE.id}`,
          kind: "vehicle_private_use",
          vehicleId: OWNED_VEHICLE.id,
          privateUsePercent: 101,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects an acquisition cost on a car NOT bought this year", async () => {
    // A cost on a car bought earlier would be read as a pool balance it isn't.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: false,
          costPence: 2_000_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a missing cost on a car bought this year", async () => {
    // A car bought this year with no cost has nothing to compute an allowance
    // from.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: true,
          costPence: null,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts an acquisition answer that carries both the boolean and the cost consistently", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: true,
          costPence: 2_000_000,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("rejects a vehicleId that is not on the caller's roster", async () => {
    // Same ownership re-check already enforced for motor_method,
    // vehicle_attribution and missing_vehicle_costs — a stranger's vehicle id
    // must 404 here too, not merely fail shape validation. This is a DIFFERENT
    // status from the brief's own illustrative snippet (which wrote 400): the
    // route's existing ownership check ("REFUSES a vehicle id the session's
    // profile does not own", above) already established 404 as the answer for
    // exactly this class of rejection, so this test follows that precedent
    // rather than the brief's shorthand.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_co2:someone-elses-car",
          kind: "vehicle_co2",
          vehicleId: "someone-elses-car",
          co2GramsPerKm: 120,
        },
      }),
    );
    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts a valid CO2 answer for an owned car", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_co2:${OWNED_VEHICLE.id}`,
          kind: "vehicle_co2",
          vehicleId: OWNED_VEHICLE.id,
          co2GramsPerKm: 120,
        },
      }),
    );
    expect(res.status).toBe(201);
  });

  it("accepts a turnover declaration with both figures", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 3_000_000,
          cisDeductedPence: 600_000,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalled();
  });

  it("accepts a CIS materials declaration, including a zero", async () => {
    // Zero is "my statements show no materials" — a real answer that must be
    // storable, or the question can never be cleared.
    for (const materialsPence of [800_000, 0]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "cis_materials_declared",
            kind: "cis_materials_declared",
            materialsPence,
          },
        }),
      );
      expect(res.status).toBe(201);
    }
  });

  it("rejects fractional or negative CIS materials pence", async () => {
    for (const materialsPence of [800_000.5, -100]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "cis_materials_declared",
            kind: "cis_materials_declared",
            materialsPence,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
  });

  it("accepts CIS materials LARGER than a turnover already declared", async () => {
    // Deliberately not cross-validated. The two arrive as separate answers in
    // either order, so a rule rejecting materials above turnover would reject a
    // truthful figure typed first. Their relationship is a second-check
    // concern, not a validity one.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cis_materials_declared",
          kind: "cis_materials_declared",
          materialsPence: 99_000_000,
        },
      }),
    );
    expect(res.status).toBe(201);
  });

  it("rejects a turnover declaration missing its CIS figure", async () => {
    // BOTH are required: a turnover with no CIS figure would compute a refund
    // of the entire tax due. Zero is a real answer (gross-payment status) and
    // is accepted; absent is not.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 3_000_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects fractional or negative turnover pence", async () => {
    for (const turnoverPence of [3_000_000.5, -100]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "turnover_declared",
            kind: "turnover_declared",
            turnoverPence,
            cisDeductedPence: 600_000,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a month count above the twelve a tax year has", async () => {
    // Unbounded, a 120 here would inflate the use-of-home flat rate tenfold
    // with nothing downstream noticing — the figure renders perfectly.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "use_of_home_months",
          kind: "use_of_home_months",
          monthsWorkedFromHome: 13,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts a fractional month count — starting mid-month is ordinary", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "use_of_home_months",
          kind: "use_of_home_months",
          monthsWorkedFromHome: 7.5,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalled();
  });

  it("rejects a negative Pence amount", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cash_withdrawal:x",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: -500,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("ACCEPTS a fractional count field (hours, miles) — they are counts, not pence", async () => {
    // 37.5 hours a month and 8,200.5 miles are ordinary answers. Holding them
    // to the integer rule that protects Pence made the UI's own decimal input
    // 400, and the question came back unanswerable on every reload.
    const fractionalHours = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 37.5,
        },
      }),
    );
    expect(fractionalHours.status).toBe(201);

    const fractionalMiles = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 8_200.5,
        },
      }),
    );
    expect(fractionalMiles.status).toBe(201);
  });

  it("still rejects a negative or non-finite count field", async () => {
    // Relaxing "integer" must not relax "non-negative and real" with it —
    // negative miles or hours are not a legitimate answer in either direction.
    const negativeMiles = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: -100,
        },
      }),
    );
    expect(negativeMiles.status).toBe(400);

    const notANumber = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: "twelve",
        },
      }),
    );
    expect(notANumber.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("401s when there is no signed-in session, and derives nothing", async () => {
    state.profile = null;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(401);
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // 403 rather than 401, and it must derive nothing: the caller is a known
  // customer who simply has not presented their second factor.
  it("403s a caller who owes a second factor, and derives nothing", async () => {
    mfaGateRefuses.mockReturnValueOnce(true);
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("mfa_required");
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("500s when the store write fails, and reports failure rather than ok", async () => {
    state.saveAnswerResult = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.ok).not.toBe(true);
  });
});

describe("isValidAnswer — the new expense-form kinds", () => {
  // Reached through the route, since isValidAnswer is module-private.
  async function post(answer: unknown) {
    return await POST(
      new Request("http://localhost/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId: "lead-1", answer }),
      }),
    );
  }

  it("accepts a group work amount in whole pence", async () => {
    const res = await post({
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 786_000,
    });
    expect(res.status).toBe(201);
  });

  it("refuses a fractional or negative group work amount", async () => {
    for (const workPence of [1.5, -1]) {
      const res = await post({
        questionId: "group_work_amount:travis perkins",
        kind: "group_work_amount",
        merchantKey: "travis perkins",
        workPence,
      });
      expect(res.status).toBe(400);
    }
  });

  it("accepts additional expense rows and an empty list", async () => {
    for (const items of [[], [{ label: "Site radio", workPence: 4_500 }]]) {
      const res = await post({
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items,
      });
      expect(res.status).toBe(201);
    }
  });

  it("refuses an additional expense row with no label", async () => {
    const res = await post({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [{ label: "  ", workPence: 4_500 }],
    });
    expect(res.status).toBe(400);
  });

  // ⚠️ The drafts must NOT be accepted as answers. They carry a WORK-use
  // percentage, and everything downstream stores PRIVATE use — storing one where
  // a private-use percentage belongs is the four-fold under-claim.
  // isValidAnswer returns false for them exactly as it does for vehicle_roster;
  // the route converts them separately.
  it("refuses a work-use draft as if it were an answer", async () => {
    const res = await post({
      questionId: "apportionment:vodafone",
      kind: "apportionment_work_use",
      merchantKey: "vodafone",
      workUsePercent: 70,
    });
    // Rejected by isValidAnswer, then accepted by the draft path in Task 13.
    // Until that task lands this is a 400, which is the safe direction.
    expect(res.status).toBe(400);
  });
});
