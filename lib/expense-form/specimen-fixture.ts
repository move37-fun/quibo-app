// lib/expense-form/specimen-fixture.ts
/**
 * Rich's specimen, adapted into our `Proposal` shape.
 *
 * ⛔ FICTIONAL SPECIMEN DATA — see test/fixtures/rich-specimen/README.md. Never
 * prefill a real customer from it: Rich is explicit that the 80% van use, 70%
 * phone, £300 food estimate and five homeworking hours must not become defaults.
 *
 * The mapping from his ten groups onto our nine claim categories is written out
 * rather than inferred, because it is the assumption the golden master rests on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";

const DIR = join(process.cwd(), "test/fixtures/rich-specimen");

interface SpecimenGroup {
  id: string;
  category: string;
  title: string;
  totalMinor: number;
  merchants: string[];
  transactionIds: string[];
  sources: {
    file: string;
    date: string;
    description: string;
    amountMinor: number;
  }[];
}

/** The specimen bank PDFs, in the same order as each payment's source index. */
export function specimenPreviewStatementFiles(): readonly string[] {
  const raw = JSON.parse(
    readFileSync(join(DIR, "bank-form-input.json"), "utf8"),
  ) as { groups: SpecimenGroup[] };
  const bankFiles = [
    ...new Set(
      raw.groups.flatMap((group) => group.sources.map((source) => source.file)),
    ),
  ].sort();
  return [...bankFiles, "preview/excluded-samples.txt"];
}

/** Rich's category codes → our nine. `null` means the group produces no proposal. */
const CATEGORY: Record<string, ExpenseCategoryId | null> = {
  tools_materials: "materials",
  vehicle_running: "motor_and_fuel",
  phone_internet: "phone_and_internet",
  clothing_laundry: "protective_clothing",
  accountancy_legal: "professional_fees",
  food_shopping: "travel_and_subsistence",
  // Rich skips these two outright: "if (g.category === 'not_expense' ||
  // g.category === 'excluded') continue".
  not_expense: null,
  excluded: null,
};

export function specimenProposals(): readonly Proposal[] {
  const raw = JSON.parse(
    readFileSync(join(DIR, "bank-form-input.json"), "utf8"),
  ) as { groups: SpecimenGroup[] };

  return raw.groups.flatMap((g) => {
    const category = CATEGORY[g.category];
    if (category === null || category === undefined) return [];
    return [
      asProposal({
        group: {
          merchantKey: g.id,
          // The first merchant, which is what our categoriser would have seen.
          exampleDescription: g.merchants[0] ?? g.title,
          lines: [],
          totalPence: g.totalMinor,
        },
        outcome: {
          kind: "proposed",
          category,
          confidence: "high",
          reason: `${g.title}.`,
        },
      }),
    ];
  });
}

/**
 * The development Questions page uses every fictional statement payment.
 * Split the specimen's two mixed-merchant groups so a card named for one
 * merchant never contains another merchant's payments. The golden-master
 * proposals above stay untouched.
 */
export function specimenPreviewProposals({
  includeExcluded = false,
}: {
  includeExcluded?: boolean;
} = {}): readonly Proposal[] {
  const raw = JSON.parse(
    readFileSync(join(DIR, "bank-form-input.json"), "utf8"),
  ) as { groups: SpecimenGroup[] };
  const groups = new Map(raw.groups.map((group) => [group.id, group]));
  const sourceFiles = specimenPreviewStatementFiles();
  const previewProposals = [
    ...specimenProposals().map((proposal) => {
      const specimen = groups.get(proposal.group.merchantKey);
      // The reference's shopping and food merchants are AI-left-out examples.
      // Only the opt-in preview changes their classifier outcome.
      if (!includeExcluded || specimen?.category !== "food_shopping")
        return proposal;
      return asProposal({
        group: proposal.group,
        outcome: {
          kind: "personal",
          confidence: "high",
          reason: "Food and shopping looked personal.",
          personalReason: "food_shopping",
        },
      });
    }),
    ...(includeExcluded
      ? raw.groups
          .filter((group) => group.category === "excluded")
          .map((group) =>
            asProposal({
              group: {
                merchantKey: group.id,
                exampleDescription: group.merchants[0] ?? group.title,
                lines: [],
                totalPence: group.totalMinor,
              },
              outcome: { kind: "never_allowable", matched: group.title },
            }),
          )
      : []),
  ];
  const splitProposals = previewProposals.flatMap((proposal) => {
    const specimen = groups.get(proposal.group.merchantKey);
    if (!specimen) throw new Error("Specimen group is missing");
    const byMerchant = new Map(
      specimen.merchants.map((merchant) => [
        merchant,
        [] as typeof specimen.sources,
      ]),
    );
    for (const source of specimen.sources) {
      const merchant =
        specimen.merchants.length === 1
          ? specimen.merchants[0]
          : specimen.merchants.find((name) =>
              source.description.toLowerCase().includes(name.toLowerCase()),
            );
      if (!merchant)
        throw new Error(`Unmatched specimen payment: ${source.description}`);
      byMerchant.get(merchant)?.push(source);
    }
    return specimen.merchants.map((merchant, index) => {
      const sources = byMerchant.get(merchant) ?? [];
      if (sources.length === 0)
        throw new Error(`No specimen payments for ${merchant}`);
      const lines = sources.map((source) => {
        const sourceFileIndex = sourceFiles.indexOf(source.file);
        if (sourceFileIndex < 0)
          throw new Error(`Missing specimen source file: ${source.file}`);
        return {
          date: source.date,
          description: source.description,
          moneyOutPence: source.amountMinor,
          sourceFileIndex,
        };
      });
      return asProposal({
        group: {
          merchantKey:
            index === 0
              ? specimen.id
              : `${specimen.id}-${merchant.toLowerCase().replaceAll(" ", "-")}`,
          exampleDescription: merchant,
          lines,
          totalPence: lines.reduce((sum, line) => sum + line.moneyOutPence, 0),
        },
        outcome: proposal.outcome,
      });
    });
  });
  if (!includeExcluded) return splitProposals;
  const extraSourceIndex = sourceFiles.indexOf("preview/excluded-samples.txt");
  const extraExamples = [
    {
      key: "ordinary-clothing",
      description: "HIGH STREET FASHION",
      date: "2025-10-14",
      amount: 9_500,
      outcome: {
        kind: "personal",
        confidence: "high",
        reason: "Everyday clothes and footwear.",
        personalReason: "ordinary_clothing",
      },
    },
    {
      key: "other-personal",
      description: "STREAMING MEMBERSHIP",
      date: "2025-11-03",
      amount: 1_900,
      outcome: {
        kind: "personal",
        confidence: "high",
        reason: "Private entertainment subscription.",
        personalReason: "other",
      },
    },
    {
      key: "unknown-place",
      description: "MYSTERY TRADING",
      date: "2025-12-12",
      amount: 4_500,
      outcome: {
        kind: "unplaceable",
        reason: "Could not identify this merchant.",
      },
    },
    {
      key: "cash-withdrawal",
      description: "ATM CASH WITHDRAWAL",
      date: "2026-01-08",
      amount: 10_000,
      outcome: { kind: "unplaceable", reason: "Cash withdrawn from an ATM." },
    },
  ] as const;
  return [
    ...splitProposals,
    ...extraExamples.map((example) =>
      asProposal({
        group: {
          merchantKey: example.key,
          exampleDescription: example.description,
          lines: [
            {
              date: example.date,
              description: example.description,
              moneyOutPence: example.amount,
              sourceFileIndex: extraSourceIndex,
            },
          ],
          totalPence: example.amount,
        },
        outcome: example.outcome,
      }),
    ),
  ];
}

/**
 * The one vehicle the specimen names. A vehicle card reads its private-use
 * share from `vehicle_private_use:<vehicleId>` — keyed on this id, never on
 * the "van" merchant group — so the id has to exist independently of any
 * merchant key and be threaded into `buildExpenseForm`'s `knownVehicles` by
 * the test (resolution 2: the brief's `apportionment:van` answer was wrong —
 * there is no merchant-keyed apportionment on a vehicle card at all).
 */
export const SPECIMEN_VAN: Vehicle = {
  id: "specimen-van",
  label: "Van",
  kind: "van",
};

/**
 * The specimen's saved answers, as our `Answer` union.
 *
 * ⚠️ NOTE WHAT IS ABSENT, DELIBERATELY. `customer-answers.json` records
 * `previous_method: null` for the vehicle and `service_type: null` for the
 * accountant, and `qualifying_type_confirmed: false` for the clothing — none
 * of those has a real answer here either, and that is the whole point of the
 * golden master: they are what holds three of Rich's four amounts out of the
 * draft total (the fourth, food, is held because its £300 is a group-level
 * estimate that never has a per-transaction claim to confirm at all).
 *
 * Two answers here are NOT in the task-11 brief's draft and were added under
 * resolution 1, each justified against what a real subbie would genuinely
 * have told us on this form (never invented to hit the target figure):
 *
 * 1. `confirm_batch:materials` (the brief had `confirm_group:materials`,
 *    the WRONG question id). `specimenProposals` hard-codes every proposal's
 *    confidence at "high" — this is what our categoriser would produce for an
 *    unambiguous "Travis Perkins / Screwfix" merchant pair — and
 *    `decidingAnswer` (lib/live-questions/effective-category.ts) looks up a
 *    high-confidence claim under `confirm_batch`, never `confirm_group`. The
 *    fixture's `business_purchases.business_share_percent: 100` is the real
 *    subbie's "all of it was for work" answer; this is that answer stored
 *    under the id the code actually reads.
 * 2. `confirm_batch:phone`, accepted, category `phone_and_internet`. The
 *    brief supplied only the phone's `apportionment` (the 70%-work split) and
 *    never the accept itself — `customer-answers.json`'s `phone.business_percent:
 *    70` is meaningless unless the subbie also confirmed the Vodafone bill was
 *    a work cost in the first place, exactly as they did for materials. Without
 *    this the phone group has an apportionment but nothing to apportion:
 *    `applyAnswers` requires a `confirm_batch`/`confirm_group` acceptance
 *    before it will mint a claim at all (`decidingAnswer` gates the whole
 *    branch), so the card stays `needs_answer` and the draft total comes out
 *    at £10,200, not £10,519.20 — confirmed by running the form before this
 *    answer was added (see the task report's figure trace).
 */
export function specimenAnswers(): readonly Answer[] {
  return [
    // "All for work" — business_share_percent: 100. £10,200 in full.
    {
      questionId: "confirm_batch:materials",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    },
    // The subbie confirmed the Vodafone bill was a work cost (see doc comment,
    // resolution 1, answer 2) — without this the apportionment below has
    // nothing to apportion.
    {
      questionId: "confirm_batch:phone",
      kind: "confirm_batch",
      accepted: true,
      category: "phone_and_internet",
    },
    // 70% work ⇒ 30% private. Rich asks work use; we store private.
    {
      questionId: "apportionment:phone",
      kind: "apportionment",
      privateUsePercent: 30,
    },
    // The vehicles used for work this tax year — just the one van. Answering
    // this is what lets `buildQuestions` move on to ask its METHOD, which is
    // the question that actually holds the van (see below).
    {
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [SPECIMEN_VAN],
    },
    // 80% work ⇒ 20% private, keyed on the VEHICLE per resolution 2 — a
    // vehicle card reads `vehicle_private_use:<vehicleId>`, not a
    // merchant-keyed `apportionment`. Answered, and STILL NOT ENOUGH: no
    // `motor_method:specimen-van` answer exists, so `buildQuestions` keeps the
    // method question outstanding and the van card held — see the golden
    // master test "HOLDS the van…".
    {
      questionId: "vehicle_private_use:specimen-van",
      kind: "vehicle_private_use",
      vehicleId: "specimen-van",
      privateUsePercent: 20,
    },
  ];
}
