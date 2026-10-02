"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategoryId,
} from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import {
  manualCostMonthLabel,
  REVIEW_COST_GROUPS,
} from "@/lib/expense-form/manual-costs";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type {
  CapitalAllowanceWithheldReason,
  RecomputeResult,
  WithheldReason,
} from "@/lib/recompute/types";
import { formatPence } from "@/lib/statement-parse/money";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { GroupLines } from "./GroupLines";
import { TransactionLedger } from "./TransactionLedger";

/**
 * Customer-readable text for a component we deliberately did not include.
 *
 * A Record keyed on the union, so adding a `WithheldReason` without writing its
 * wording is a compile error rather than a blank line on the one screen whose
 * job is explaining the figure.
 */
const WITHHELD_TEXT: Record<WithheldReason, string> = {
  mileage_rates_not_signed_off:
    "We can't work out your mileage for this tax year yet, so it isn't included in this total.",
  // Says plainly that the miles are NOT lost, only not priced yet. Without
  // that, a rider reads "not included" as "you can't claim it" and either
  // under-claims or adds it back by hand at the car rate — which is the
  // over-claim this whole question exists to prevent.
  mileage_motorcycle_not_supported:
    "Motorcycles are paid at a different rate from cars and vans, so we work those miles out by hand. They're not in this total yet. We'll come back to you with the figure.",
  use_of_home_below_minimum:
    "You told us you work fewer than 25 hours a month at home, so the use-of-home allowance doesn't apply.",
  use_of_home_months_not_answered:
    "Tell us how many months you worked from home and we'll add your use-of-home allowance to this total.",
  vehicle_private_use_not_answered:
    "Tell us how much you use your vehicle privately and we'll add its running costs to this total.",
};

/**
 * Customer-readable text for a car's capital allowance withheld from box 25.
 *
 * A SEPARATE Record from `WITHHELD_TEXT`, for the same reason `capitalAllowances`
 * is a separate field on `RecomputeResult`: these reasons are about box 25, not
 * box 20, and none of them belong in "your total expenses" copy.
 *
 * `capital_allowance_not_first_year` in particular must NOT read as "you can't
 * claim" — it means a human needs to price the car's pool balance, not that the
 * subbie is ineligible. None of these three promise a figure or a timescale.
 */
const CAPITAL_ALLOWANCE_WITHHELD_TEXT: Record<
  CapitalAllowanceWithheldReason,
  string
> = {
  capital_allowance_rates_not_signed_off:
    "We can't work out your car's capital allowance for this tax year yet, so it isn't shown here.",
  // "A human needs to check this", never "you're not eligible" — the pool
  // balance for a car bought in an earlier year is cost minus every prior
  // allowance, a figure this total does not hold and will not guess.
  capital_allowance_not_first_year:
    "Your car wasn't bought this tax year, so working out its capital allowance needs someone to check your records by hand. It isn't shown here yet.",
  capital_allowance_inputs_outstanding:
    "Tell us your car's CO2 figure and how much you use it privately, and we'll work out its capital allowance and show it separately here.",
  // PCP or "not sure". Says a person will look, and does NOT say no — Aaron
  // declined to decide these from the customer's own label for the agreement, so
  // this copy must not imply the answer in either direction.
  capital_allowance_finance_type_for_review:
    "We need to check your car finance agreement before we can work out its capital allowance. One of us will look at it. It isn't shown here yet.",
};

/**
 * The sentence that makes an apportioned group header reconcile against its own
 * payment lines — or null when there is nothing to reconcile.
 *
 * THE BUG THIS FIXES was found on staging, 14 Aug 2026: an EE MOBILE DD group
 * header read £78.00 above 12 expanded lines of £32.50 (£390.00). The £78.00 was
 * CORRECT — the customer had answered "80% personal" — but nothing on the screen
 * said so, while every other group's header equalled its lines exactly. A
 * customer who checks the arithmetic on the one group that was apportioned found
 * a mismatch they could not explain from the screen whose whole purpose is
 * making the figure checkable.
 *
 * GATED ON `claimablePence !== grossPence`, not merely on a non-null basis: a
 * customer who says all £300 of a cash withdrawal was business has a basis but
 * no gap, and a note explaining a difference that isn't there is noise on a
 * screen already dense with figures.
 *
 * It RENDERS the stored `claimablePence` and never re-derives it —
 * `afterPrivateUse` rounds, so recomputing the claim here could print a figure
 * one penny from the one being authorised. The percentage is shown as BUSINESS
 * use (`100 - privateUsePercent`); the stored answer is the PRIVATE share, and
 * inverting it is the one mistake here that would read as perfectly plausible.
 */
function basisNote(claim: ConfirmedClaim): string | null {
  const { basis, claimablePence } = claim;
  if (basis === null || claimablePence === basis.grossPence) return null;

  // "withdrawn" only for cash, where a declared portion is what makes the gross
  // a withdrawal rather than a bill.
  const gross = `${formatPence(basis.grossPence)} ${
    basis.declaredSpentPence === null ? "total" : "withdrawn"
  }`;
  const declared =
    basis.declaredSpentPence === null
      ? ""
      : `, and you told us ${formatPence(basis.declaredSpentPence)} of it was business spend`;
  const share =
    basis.privateUsePercent === null
      ? ""
      : `, of which ${100 - basis.privateUsePercent}% is business use`;

  return `${gross}${declared}${share}, so ${formatPence(claimablePence)} is claimed.`;
}

function claimRenderKey(claim: ConfirmedClaim): string {
  return [
    claim.proposal.group.merchantKey,
    claim.category,
    claim.claimablePence,
    claim.basis?.grossPence ?? "gross",
    claim.basis?.declaredSpentPence ?? "declared",
    claim.basis?.privateUsePercent ?? "full",
  ].join(":");
}

type CategoryConfirmationRow = {
  category: ExpenseCategoryId;
  label: string;
  totalPence: number;
  paymentCount: number;
  lineKeys: readonly string[];
  claims: readonly ConfirmedClaim[];
};

type ExcludedConfirmationRow = {
  group: AppliedAnswers["excluded"][number]["group"];
  reasons: readonly string[];
};

function categoryConfirmationRows(
  applied: AppliedAnswers,
  ledgerRows: readonly LedgerRow[],
): readonly CategoryConfirmationRow[] {
  const byCategory = new Map<ExpenseCategoryId, ConfirmedClaim[]>();
  for (const claim of applied.confirmed) {
    const claims = byCategory.get(claim.category) ?? [];
    claims.push(claim);
    byCategory.set(claim.category, claims);
  }

  return EXPENSE_CATEGORIES.flatMap((category) => {
    const claims = byCategory.get(category.id);
    if (!claims) return [];
    const claimedMerchantKeys = new Set(
      claims.map((claim) => claim.proposal.group.merchantKey),
    );
    const categoryLedgerRows = ledgerRows.filter(
      (row) =>
        row.category === category.id &&
        claimedMerchantKeys.has(row.merchantKey),
    );
    return [
      {
        category: category.id,
        label: category.label,
        totalPence: claims.reduce(
          (sum, claim) => sum + claim.claimablePence,
          0,
        ),
        paymentCount:
          ledgerRows.length > 0
            ? categoryLedgerRows.length
            : claims.reduce(
                (sum, claim) => sum + claim.proposal.group.lines.length,
                0,
              ),
        lineKeys: categoryLedgerRows.map((row) => row.lineKey),
        claims,
      },
    ];
  }).sort((a, b) => b.totalPence - a.totalPence);
}

function excludedConfirmationRows(
  applied: AppliedAnswers,
): readonly ExcludedConfirmationRow[] {
  const byMerchant = new Map<string, ExcludedConfirmationRow>();
  for (const excluded of applied.excluded) {
    const existing = byMerchant.get(excluded.group.merchantKey);
    byMerchant.set(excluded.group.merchantKey, {
      group: excluded.group,
      reasons: existing
        ? Array.from(new Set([...existing.reasons, excluded.reason]))
        : [excluded.reason],
    });
  }
  return Array.from(byMerchant.values());
}

/**
 * The screen that makes the authorisation real rather than decorative.
 *
 * Aaron, 10 Aug 2026: "we should then show the client the total expense figure
 * with either all transactions that make up that figure or at the very least it
 * needs to be drillable so they can see how each payment has been classified …
 * for them to reliably authorise them." That is a CORRECTNESS requirement, not
 * UX polish: box 20 is a declared figure on a signed return, and a wrong one
 * reconciles perfectly against everything else on the page.
 *
 * THE AUTHORISE CONTROL IS ABSENT, NOT DISABLED, while the result is
 * provisional. A total computed with questions still outstanding is a silent
 * under-claim; a disabled button invites a workaround, a missing one does not.
 *
 * Presentational only — it renders the recompute result it is given and decides
 * nothing. In particular it does not run the second check: `flags` arrives
 * already filtered through `runSecondCheck`'s closed gate.
 */
export function AuthorizationSummary({
  result,
  applied,
  flags,
  onAuthorize,
  nextStepHref,
  savedFeePence,
  payToDownload = false,
  ledgerRows = [],
  ledgerOwnership,
  reviewHref,
  onLedgerSaved,
  onLedgerUnsettledChange,
}: {
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  /**
   * OPTIONAL, because the step it would trigger does not exist yet: nothing
   * files, and nothing hands the case to Aaron. Omitting it renders a plain
   * "what happens next" line instead of a button — a control that silently did
   * nothing would be worse than no control, on the one screen whose whole
   * purpose is that the customer can trust what it says.
   */
  onAuthorize?: () => void;
  /** Route to the shared Form step when this is the Questions recap. */
  nextStepHref?: string;
  /**
   * The filing fee to show against the authorise action, in pence, or null/absent
   * when there is none to show.
   *
   * ⚠️ THIS IS THE AMOUNT ON THE STORED MANDATE, and it must stay that way. The
   * caller reads it off the payment row (`latestMandateForLead(...).amountPence`) —
   * the SAME row `chargeFilingFee` bills. It must NEVER be re-derived here from
   * `feeToChargePence` or `bandedFeePence`: the fee is resolved and persisted when
   * the mandate is created, so a fresh lookup against a claim that has moved since
   * would quote a price the customer never authorised. `app/api/dashboard/authorize`
   * makes the same point about its own `feePence`, for the same reason.
   *
   * OPTIONAL, and absent means today's plain authorise button. That is the correct
   * rendering for an unpriced cohort (NULL, internal, legacy-free) and for anyone
   * with no mandate yet — `CardMandateForm` shows the figure on that path instead.
   */
  savedFeePence?: number | null;
  payToDownload?: boolean;
  /** The case-wide ledger behind the category totals. */
  ledgerRows?: readonly LedgerRow[];
  /** Present only while corrections are still allowed. */
  ledgerOwnership?: CaseOwnership;
  /** The review surface used to change group-wide answers. */
  reviewHref?: string;
  /** Recompute the totals after an in-place ledger correction lands. */
  onLedgerSaved?: () => void;
  /** Reports pending ledger batches to an outer authorisation control. */
  onLedgerUnsettledChange?: (delta: 1 | -1) => void;
}) {
  const [unsettledLedgerBatches, setUnsettledLedgerBatches] = useState(0);
  const handleUnsettledChange = useCallback(
    (delta: 1 | -1) => {
      setUnsettledLedgerBatches((current) => Math.max(0, current + delta));
      onLedgerUnsettledChange?.(delta);
    },
    [onLedgerUnsettledChange],
  );
  /**
   * The parts of box 20 that are NOT merchant claims.
   *
   * `lib/recompute/expenses.ts` builds the total as
   * `confirmedClaims + missingVehicle + mileage + useOfHome`, but the
   * itemisation below listed only the claims — so the lines on screen summed to
   * LESS than the figure above them, with nothing naming the difference. In the
   * worst case (a subbie with no statements and a use-of-home answer) the whole
   * total was one of these and the itemisation was empty.
   *
   * Aaron, 10 Aug 2026, made this itemisation a CORRECTNESS requirement — "for
   * them to reliably authorise them" — so anything that reaches the total has to
   * be nameable here. These three have no merchant lines behind them, hence a
   * flat label-and-amount row rather than a `GroupLines` disclosure.
   *
   * Zero is filtered out rather than shown: a £0 row reads as a decided nil
   * claim, which is the same reason `useOfHomeMonthlyRate` returns null rather
   * than 0 below the hours floor.
   */
  const allowances = [
    {
      key: "use-of-home",
      label: "Working from home allowance",
      pence: result.expenses.useOfHomePence ?? 0,
    },
    {
      key: "mileage",
      label: "Mileage allowance",
      pence: result.expenses.mileagePence ?? 0,
    },
    {
      key: "vehicle-running-costs",
      label: "Vehicle running costs",
      pence: result.expenses.missingVehiclePence,
    },
    {
      key: "van-purchase",
      label: "Van bought outright (work-use share)",
      pence: result.expenses.vanPurchasePence ?? 0,
    },
  ].filter((a) => a.pence > 0);

  /**
   * The refund — Rich's page 7 leads with it ("Then they get amount to reclaim").
   *
   * ⚠️ IT IS A REFUND ONLY WHEN POSITIVE. `lib/recompute/recompute.ts` computes it as
   * `box38 (CIS deducted) - taxDuePence`, so a subbie whose tax bill exceeds what was
   * deducted at source gets a NEGATIVE figure: they owe money rather than being owed
   * it. Rendering that under a "you're due back" heading would be both wrong and
   * alarming, and `POST /api/prepared-return` refuses a net loss anyway — so the sign
   * is branched on rather than assumed. Zero is its own case: nobody owes £0, so it
   * must not read as a debt.
   *
   * Before 9 Sep 2026 this figure was never shown to the customer at all. It was
   * persisted, and it sized the fee band, and that was all — so the screen asked them
   * to authorise their EXPENSES total while the amount they would actually get back,
   * and the reason they were in the £49 band rather than the £99 one, stayed invisible.
   */
  const reclaimPence = result.overpaidPence;
  const categoryRows = categoryConfirmationRows(applied, ledgerRows);
  const excluded = excludedConfirmationRows(applied);
  const confirmedCategoriesByMerchant = new Map<
    string,
    Set<ExpenseCategoryId>
  >();
  for (const claim of applied.confirmed) {
    const merchantKey = claim.proposal.group.merchantKey;
    const categories =
      confirmedCategoriesByMerchant.get(merchantKey) ?? new Set();
    categories.add(claim.category);
    confirmedCategoriesByMerchant.set(merchantKey, categories);
  }
  const excludedMerchantKeys = new Set(
    excluded.map((item) => item.group.merchantKey),
  );
  const excludedLedgerRows = ledgerRows.filter((row) => {
    // A decided null category is an explicit per-line exclusion, including the
    // mixed group that still has other claimed lines and therefore never enters
    // `applied.excluded`.
    if (row.category === null && row.source !== "suggested") return true;
    if (!excludedMerchantKeys.has(row.merchantKey)) return false;
    // Policy exclusions (mileage already claimed, use of home handled by the
    // allowance) retain a category. In a split merchant, categories that also
    // produced claims are not part of the excluded amount.
    return !confirmedCategoriesByMerchant
      .get(row.merchantKey)
      ?.has(row.category as ExpenseCategoryId);
  });
  const explicitlyExcludedMerchants = new Map<string, string>();
  for (const row of excludedLedgerRows) {
    if (row.category === null) {
      explicitlyExcludedMerchants.set(row.merchantKey, row.description);
    }
  }
  const excludedReasons = excluded.map((item) => ({
    merchantKey: item.group.merchantKey,
    label: item.group.exampleDescription,
    reasons: [...item.reasons],
  }));
  for (const [merchantKey, label] of explicitlyExcludedMerchants) {
    const existing = excludedReasons.find(
      (item) => item.merchantKey === merchantKey,
    );
    const reason = "You marked these payments as not for the business.";
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    } else {
      excludedReasons.push({ merchantKey, label, reasons: [reason] });
    }
  }
  const excludedTotalPence =
    ledgerRows.length > 0
      ? excludedLedgerRows.reduce((sum, row) => sum + row.amountPence, 0)
      : excluded.reduce((sum, item) => sum + item.group.totalPence, 0);
  const excludedPaymentCount =
    ledgerRows.length > 0
      ? excludedLedgerRows.length
      : excluded.reduce((sum, item) => sum + item.group.lines.length, 0);
  const allowedCapitalAllowances = result.capitalAllowances.filter(
    (allowance): allowance is Extract<typeof allowance, { kind: "allowed" }> =>
      allowance.kind === "allowed",
  );

  return (
    <Card data-slot="authorisation-summary">
      <CardHeader>
        {reclaimPence > 0 ? (
          <>
            <CardTitle>You&apos;re due back</CardTitle>
            <p data-slot="reclaim-total" className="text-4xl tabular-nums">
              {formatPence(reclaimPence)}
            </p>
          </>
        ) : reclaimPence === 0 ? (
          <>
            <CardTitle>No refund for this year</CardTitle>
            <p data-slot="reclaim-none" className="text-sm">
              These figures don&apos;t show a refund for this year. One of us
              will go through them with you before anything is filed.
            </p>
          </>
        ) : (
          <>
            {/* TODO(aaron): CUSTOMER-FACING REGULATED COPY, UNSIGNED. This tells a
                subbie they may OWE tax — a statement about their liability, the
                opposite direction from every other figure we show them. Gabriel chose
                to state it (9 Sep 2026) rather than withhold the figure, over the
                alternative of a neutral "we need to look at this with you" notice.
                It is hedged deliberately ("suggest", "may", and nothing is filed on
                it), and no fee or pay action is offered on this branch. Needs Aaron's
                wording before it meets a real customer. A CIS subbie has 20% deducted
                at source, so this branch is rare — which is why it did not block the
                page, not a reason to leave it unreviewed. */}
            <CardTitle>You may owe tax for this year</CardTitle>
            <p data-slot="reclaim-owed" className="text-4xl tabular-nums">
              {formatPence(-reclaimPence)}
            </p>
            <p data-slot="reclaim-owed-note" className="text-sm">
              These figures suggest you may owe this rather than being due a
              refund. Nothing is filed on that. One of us will go through it
              with you first.
            </p>
          </>
        )}
        <CardDescription>Estimate: confirm before you file.</CardDescription>
        {reviewHref && !ledgerOwnership && (
          <a
            href={reviewHref}
            className="text-sm font-medium underline underline-offset-4"
          >
            Edit answers and expenses in Questions
          </a>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-6">
        {/* The expenses total, demoted from the card's title on 9 Sep 2026 so the
            refund could lead (Rich's page 7) — but kept directly above its own
            itemisation, and still carrying `data-slot="box20-total"`.
            ⚠️ Aaron made that itemisation a CORRECTNESS requirement, 10 Aug 2026 —
            "for them to reliably authorise them" — so this figure and every line
            feeding it stay on screen. Demoting the heading is presentational;
            removing the total would not be. */}
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium">Total expenses</span>
          <span
            data-slot="box20-total"
            className="text-lg font-semibold tabular-nums"
          >
            {/* Box 20 is a whole-pound figure; formatPence takes pence. */}
            {formatPence(result.boxes.box20 * 100)}
          </span>
        </div>

        {allowedCapitalAllowances.length > 0 && (
          <section
            data-slot="capital-allowance"
            className="flex flex-col gap-2 border-border border-y py-4"
          >
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <h3 className="font-medium">Car capital allowance</h3>
                <p className="text-muted-foreground text-xs">
                  Separate from your total expenses
                </p>
              </div>
              <span
                data-slot="capital-allowance-total"
                className="text-lg font-semibold tabular-nums"
              >
                {formatPence(result.capitalAllowancePence)}
              </span>
            </div>
            <p className="text-muted-foreground text-sm">
              {allowedCapitalAllowances.length} vehicle
              {allowedCapitalAllowances.length === 1 ? "" : "s"}
            </p>
          </section>
        )}
        {/* Named, never silently dropped: a total missing a component the
            customer expects invites "why is my figure lower than my receipts". */}
        {result.expenses.withheld.length > 0 && (
          <ul
            data-slot="withheld"
            className="flex flex-col gap-1 text-sm text-muted-foreground"
          >
            {result.expenses.withheld.map((reason) => (
              <li key={reason}>{WITHHELD_TEXT[reason]}</li>
            ))}
          </ul>
        )}

        {/* A withheld car's capital allowance, kept in its OWN list rather than
            folded into the expenses `withheld` one above: those entries are
            all about box 20, and this is about box 25 — a different box, with
            a different figure and a different fix. */}
        {result.capitalAllowances.some((v) => v.kind === "withheld") && (
          <ul
            data-slot="capital-allowance-withheld"
            className="flex flex-col gap-1 text-sm text-muted-foreground"
          >
            {result.capitalAllowances
              .filter(
                (v): v is Extract<typeof v, { kind: "withheld" }> =>
                  v.kind === "withheld",
              )
              .map((v) => (
                <li key={v.vehicleId}>
                  {CAPITAL_ALLOWANCE_WITHHELD_TEXT[v.reason]}
                </li>
              ))}
          </ul>
        )}

        {/* The INCOME side, kept out of the list above on purpose: every entry
            there is an expense left out, so a reader takes them to mean "your
            total could be higher". A withheld disposal means the opposite —
            income not yet added — and merging the two would point a customer
            in exactly the wrong direction about their figure. */}
        {result.withheldDisposalPence !== null && (
          <p
            data-slot="withheld-disposal"
            className="text-sm text-muted-foreground"
          >
            {/* THE REASON DECIDES THE SENTENCE. Until 2026-08-21 there was only one
                way to withhold a disposal — we did not know the box — and that is
                now the unreachable case. A customer who told us they sold a CAR
                needs to hear that a person is pricing it against their capital
                allowance, not that we are still deciding where it goes: the second
                invites them to wait for a box number that is already settled. */}
            {result.withheldDisposalReason === "capital_allowance_asset"
              ? `You told us you sold a car, or something else you claim a capital allowance on, for ${formatPence(result.withheldDisposalPence)}. That isn't in these figures: selling it has to be worked out against the allowance on the car rather than added as income, so one of us will do that with you before anything is filed.`
              : `You told us you sold ${formatPence(result.withheldDisposalPence)} of tools or equipment. That counts as income, and it isn't in these figures yet. We're confirming how it should be shown on your return and will come back to you before anything is filed.`}
          </p>
        )}

        {/* Aaron, 2026-08-13: "We should also make it clear we do not use that
            figure as the cost, so they need to tell us the cost separately."
            Said HERE as well as on the question, because this is the screen
            where a customer checks their figures against their paperwork and
            wonders why a number they gave us is not in the total.

            Only when they declared something — telling someone whose statements
            showed no materials that we have not counted their materials is
            noise about a figure that never existed. */}
        {result.declaredCisMaterialsPence !== null &&
          result.declaredCisMaterialsPence > 0 && (
            <p
              data-slot="declared-cis-materials"
              className="text-sm text-muted-foreground"
            >
              Your CIS statements show{" "}
              {formatPence(result.declaredCisMaterialsPence)} of materials. That
              is part of what you were paid, so it is in your turnover, but we
              don't treat it as a cost, because the statement isn't proof you
              paid for anything. Materials you actually bought are claimed from
              your own receipts and payments instead.
            </p>
          )}

        {flags.length > 0 && (
          <ul
            data-slot="second-check-flags"
            className="flex flex-col gap-1 text-sm"
          >
            {flags.map((flag) => (
              <li key={`${flag.code}:${flag.merchantKey ?? "case"}`}>
                {flag.message}
              </li>
            ))}
          </ul>
        )}

        {/* Gated, so the heading never stands alone. A customer with no claims
            and no allowances previously got "What makes up this figure" over
            nothing at all — which reads as a broken control rather than an
            empty list. */}
        {(categoryRows.length > 0 ||
          allowances.length > 0 ||
          result.expenses.manualCostsPence > 0) && (
          <div className="flex flex-col gap-4">
            <h3 className="font-medium">Your expenses by category</h3>
            {categoryRows.map((row) => (
              <div key={row.category} data-slot="claim">
                <Collapsible
                  data-slot="category-summary"
                  className="border-border border-b pb-3 last:border-b-0"
                >
                  <CollapsibleTrigger className="flex w-full items-center justify-between gap-4 text-left">
                    <span className="font-medium">{row.label}</span>
                    <span className="flex shrink-0 items-baseline gap-3">
                      <span className="font-semibold tabular-nums">
                        {formatPence(row.totalPence)}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {row.paymentCount} payment
                        {row.paymentCount === 1 ? "" : "s"} ›
                      </span>
                    </span>
                  </CollapsibleTrigger>
                  {row.claims.map((claim) => {
                    const note = basisNote(claim);
                    return note ? (
                      <p
                        // Several work-share clusters can share one merchant.
                        key={claimRenderKey(claim)}
                        data-slot="claim-basis"
                        className="mt-1 text-muted-foreground text-sm"
                      >
                        {claim.proposal.group.exampleDescription}: {note}
                      </p>
                    ) : null;
                  })}
                  <CollapsibleContent className="pt-3">
                    {ledgerRows.length > 0 ? (
                      <TransactionLedger
                        rows={ledgerRows}
                        initialFilter={{ lineKeys: row.lineKeys }}
                        ownership={ledgerOwnership}
                        onSaved={onLedgerSaved}
                        onUnsettledChange={handleUnsettledChange}
                      />
                    ) : (
                      <div className="flex flex-col gap-3">
                        {row.claims.map((claim) => {
                          const note = basisNote(claim);
                          return (
                            <div
                              // A line-corrected group can produce several claim
                              // clusters with the same merchant key.
                              key={claimRenderKey(claim)}
                              data-slot="claim"
                            >
                              <div className="flex justify-between gap-4 text-sm">
                                <span>
                                  {claim.proposal.group.exampleDescription}
                                </span>
                                <span className="tabular-nums">
                                  {formatPence(claim.claimablePence)}
                                </span>
                              </div>
                              {note ? (
                                <p
                                  data-slot="claim-basis"
                                  className="text-muted-foreground text-sm"
                                >
                                  {note}
                                </p>
                              ) : null}
                              <GroupLines
                                group={claim.proposal.group}
                                category={claim.category}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CollapsibleContent>
                </Collapsible>
              </div>
            ))}
            {result.expenses.manualCostsPence > 0 && (
              <Collapsible
                data-slot="manual-cost-summary"
                className="border-border border-b pb-3"
              >
                <CollapsibleTrigger className="flex w-full items-center justify-between gap-4 text-left">
                  <span className="font-medium">Added by you</span>
                  <span className="font-semibold tabular-nums">
                    {formatPence(result.expenses.manualCostsPence)}
                  </span>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-3 pt-3">
                  <p className="text-sm text-muted-foreground">
                    You told us these were work costs missing from your
                    statements.
                  </p>
                  {result.expenses.manualCosts.map((item) => (
                    <div
                      key={item.id}
                      className="flex justify-between gap-4 text-sm"
                    >
                      <div>
                        <p>{item.label}</p>
                        <p className="text-muted-foreground">
                          {
                            REVIEW_COST_GROUPS.find(
                              (group) => group.id === item.group,
                            )?.label
                          }{" "}
                          · {manualCostMonthLabel(item.month)}
                        </p>
                      </div>
                      <span className="shrink-0 tabular-nums">
                        {formatPence(item.workPence)}
                      </span>
                    </div>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
            {/* Flat rows, no disclosure: these have no payment lines to expand.
                Listed AFTER the merchant claims so the order reads the way the
                total is built. */}
            {allowances.length > 0 && (
              <ul
                data-slot="allowances"
                className="flex flex-col gap-1 text-sm"
              >
                {allowances.map((a) => (
                  <li key={a.key} className="flex justify-between gap-4">
                    <span className="min-w-0 flex-1 break-words">
                      {a.label}
                    </span>
                    <span className="tabular-nums">{formatPence(a.pence)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {excludedReasons.length > 0 && (
          <Collapsible
            data-slot="not-claimed"
            className="border-border border-y py-4"
          >
            <CollapsibleTrigger className="flex w-full items-center justify-between gap-4 text-left">
              <span className="font-medium">Not claimed</span>
              <span className="flex shrink-0 items-baseline gap-3">
                <span className="font-semibold tabular-nums">
                  {formatPence(excludedTotalPence)}
                </span>
                <span className="text-muted-foreground text-xs">
                  {excludedPaymentCount} payment
                  {excludedPaymentCount === 1 ? "" : "s"} ›
                </span>
              </span>
            </CollapsibleTrigger>
            <p className="mt-1 text-muted-foreground text-sm">
              {reviewHref && !ledgerOwnership
                ? "We left these out, and why. Review your answers in Questions if any are wrong."
                : "We left these out, and why. You can change any that are wrong."}
            </p>
            <CollapsibleContent className="flex flex-col gap-3 pt-3">
              <ul data-slot="excluded" className="flex flex-col gap-2 text-sm">
                {excludedReasons.map((item) => (
                  <li key={item.merchantKey} className="min-w-0 break-words">
                    <span className="font-medium">{item.label}</span>{" "}
                    <span className="text-muted-foreground">
                      {item.reasons.join(" ")}
                    </span>
                  </li>
                ))}
              </ul>
              {ledgerRows.length > 0 ? (
                <TransactionLedger
                  rows={ledgerRows}
                  initialFilter={{
                    lineKeys: excludedLedgerRows.map((row) => row.lineKey),
                  }}
                  ownership={ledgerOwnership}
                  onSaved={onLedgerSaved}
                  onUnsettledChange={handleUnsettledChange}
                />
              ) : (
                excluded.map((item) => (
                  <GroupLines
                    key={item.group.merchantKey}
                    group={item.group}
                    category={null}
                  />
                ))
              )}
              {reviewHref && ledgerOwnership ? (
                <a
                  href={reviewHref}
                  className="text-sm underline underline-offset-4"
                >
                  Change any of these
                </a>
              ) : null}
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardContent>

      <CardFooter className="justify-end">
        {unsettledLedgerBatches > 0 ? (
          <p data-slot="ledger-saving-notice" className="text-sm">
            Saving your changes before you authorise this figure…
          </p>
        ) : result.status === "provisional" ? (
          <p data-slot="provisional-notice" className="text-sm">
            You still have {result.outstandingCount} question
            {result.outstandingCount === 1 ? "" : "s"} to answer before you can
            authorise this figure.
          </p>
        ) : nextStepHref ? (
          <Button render={<Link href={nextStepHref} />} className="w-full">
            Continue to Form
          </Button>
        ) : flags.length > 0 ? (
          // A second-check flag BLOCKS, it does not annotate. A check that
          // gates nothing is decorative, and these flags exist to catch a total
          // that looks aggressive — exactly the figure a customer should not be
          // able to commit to in one click. Absent rather than disabled, for the
          // same reason as the provisional branch above. POST
          // /api/dashboard/authorize refuses independently, so this is the
          // courtesy and the route is the boundary.
          <p data-slot="flagged-notice" className="text-sm">
            Please check the points above before you authorise this figure.
          </p>
        ) : onAuthorize &&
          typeof savedFeePence === "number" &&
          reclaimPence > 0 ? (
          /* Rich's page 7: "with the section to pay to see their completed form.
             payment below at 49/99 (only show the one that they would qualify
             for)". Only one figure can appear here BY CONSTRUCTION rather than by
             filtering — `savedFeePence` is the single amount already resolved onto
             this person's mandate, so there is no band list to pick from and no way
             to show them the price they did not qualify for.
             Gated on a POSITIVE reclaim too: there is no completed form to unlock
             when the figures show no refund, and the prepared-return route refuses a
             net loss. */
          <div
            data-slot="pay-to-see-form"
            className="flex w-full flex-col gap-2"
          >
            <p className="font-medium">See your completed form</p>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-muted-foreground">One-off fee</span>
              <span
                data-slot="filing-fee"
                className="font-semibold tabular-nums"
              >
                {formatPence(savedFeePence)}
              </span>
            </div>
            <Button onClick={onAuthorize} className="w-full">
              Pay {formatPence(savedFeePence)} and{" "}
              {payToDownload ? "download my return" : "see my form"}
            </Button>
          </div>
        ) : onAuthorize ? (
          <Button onClick={onAuthorize}>Authorise this figure</Button>
        ) : (
          // Says what actually happens, rather than offering a control that
          // would do nothing — the same correction already made on the
          // missing-vehicle-costs screen's copy.
          <p data-slot="next-step-notice" className="text-sm">
            This is your figure so far. We&apos;ll check it over and be in touch
            before anything is filed.
          </p>
        )}
      </CardFooter>
    </Card>
  );
}
