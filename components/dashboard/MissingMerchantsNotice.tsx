import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface MissingMerchantsNoticeProps {
  /**
   * Merchant keys `summariseProposals` could not rebuild into a usable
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
 */
export function MissingMerchantsNotice({
  missingMerchantKeys,
}: MissingMerchantsNoticeProps) {
  if (missingMerchantKeys.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          We&apos;re still checking {missingMerchantKeys.length} transaction
          group{missingMerchantKeys.length === 1 ? "" : "s"}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        <p>
          A few of your transactions need a closer look on our side before we
          can ask you about them. This isn&apos;t something you need to do
          anything about right now.
        </p>
      </CardContent>
    </Card>
  );
}
