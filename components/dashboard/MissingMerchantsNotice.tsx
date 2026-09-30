import { InfoIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export interface MissingMerchantsNoticeProps {
  /**
   * Merchant keys `summarizeProposals` could not rebuild into a usable
   * `Proposal` (a stale category id, an unrecognised outcome string — see
   * lib/bank-statements/proposal-status.ts). This spend was categorised but
   * is neither proposed nor excluded, so it must be surfaced somewhere or it
   * silently vanishes from the tax year while every other screen looks fine.
   */
  missingMerchantKeys: readonly string[];
}

/**
 * Shared by both customer dashboard pages (the overview and the question
 * runner) so a merchant `loadCaseProposals` could not turn into a question
 * is never simply dropped by one of them — see the CaseProposals module doc
 * for why `missingMerchantKeys` exists at all. Renders nothing when there is
 * nothing to report, so callers can always mount it unconditionally.
 *
 * Deliberately makes no promise of automatic follow-up: there is no retry or
 * notification mechanism behind this yet, so the copy states the fact and
 * asks for nothing from the customer, rather than committing to a timeline
 * this pipeline cannot keep.
 *
 * ⚠️ THE COUNT IS BUSINESSES, NOT PAYMENTS, and the copy must keep saying so.
 * Each entry is a merchant GROUP, which may hold any number of transactions —
 * `groupMoneyOut` buckets a whole year's spend at one merchant into a single
 * key. Calling one such entry "1 payment" understates unresolved spend to the
 * customer in the reassuring direction: a single unplaced builders' merchant
 * could be seven payments and most of their materials.
 */
export function MissingMerchantsNotice({
  missingMerchantKeys,
}: MissingMerchantsNoticeProps) {
  if (missingMerchantKeys.length === 0) return null;
  const count = missingMerchantKeys.length;

  return (
    <Alert role="note" className="p-4">
      <InfoIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <AlertTitle className="text-base">
        We couldn&apos;t place {count} business
        {count === 1 ? "" : "es"} you paid
      </AlertTitle>
      <AlertDescription className="text-pretty">
        <p>
          {count === 1
            ? "One business on your statements"
            : "A few businesses on your statements"}{" "}
          didn&apos;t match anywhere we could ask you about, so any payments to{" "}
          {count === 1 ? "it" : "them"} aren't included yet. This isn't
          something you need to do anything about right now.
        </p>
      </AlertDescription>
    </Alert>
  );
}
