import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BlockedFamily } from "@/lib/bank-statements/parsed-status";

export interface BlockedDocumentsNoticeProps {
  /**
   * Document families `assessBatchForGrouping` could not use, straight off
   * `CaseProposals.blockedFamilies` — never a count of failed files, so this
   * can never disagree with what was actually left out of the figures shown
   * beside it.
   */
  blockedFamilies: readonly BlockedFamily[];
  /** Where "send them again" returns the subbie to re-upload. */
  reviewHref: string;
}

const FAMILY_LABEL: Record<BlockedFamily["source"], string> = {
  bank: "bank statements",
  credit_card: "credit card statements",
};

/** "bank statements" / "bank statements and credit card statements". */
function familyList(families: readonly BlockedFamily[]): string {
  const labels = families.map((family) => FAMILY_LABEL[family.source]);
  if (labels.length === 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/**
 * Shown wherever a subbie is asked to confirm figures built from a PARTIAL
 * batch — one document family usable, another blocked.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS — THE OTHER HALF OF TASK 2.
 * ---------------------------------------------------------------------------
 * `lib/live-questions/case-proposals.ts` used to refuse a partial set of
 * proposals outright, and its old comment gave the reason: showing merchant
 * totals from an incomplete batch "would ask them to confirm spend that is
 * understated ... with nothing on the screen to say so." Task 2 (15 Sep 2026)
 * deliberately removed that refusal so a healthy bank chain is no longer
 * thrown away just because the card statements failed. This component is
 * what makes that sentence stop being true in the dangerous direction: a
 * subbie confirming figures built from a partial batch is told so, on the
 * SAME screen, every time.
 *
 * ⛔ NO FIGURE, NO AMOUNT, NO SHORTFALL — states only that some documents are
 * missing from the total shown alongside it, never how much. Same boundary
 * lib/upload/parse-progress.ts holds for the pre-account surface.
 *
 * Renders nothing when nothing was blocked, so callers can mount it
 * unconditionally, the same way MissingMerchantsNotice is mounted.
 */
export function BlockedDocumentsNotice({
  blockedFamilies,
  reviewHref,
}: BlockedDocumentsNoticeProps) {
  if (blockedFamilies.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Some of your documents could not be used</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {/* "COULD NOT USE" — DELIBERATELY NOT "COULD NOT CHECK" OR "COULD NOT
        READ". Only ONE of `BlockedFamily`'s three reasons (`unreadable`) means a
        file itself could not be read or checked; the other two (`broken`,
        `period_unreadable`) mean every file in the family reconciled fine and
        only the month-to-month chain failed to join — for those, "we could not
        check" would tell a subbie we could not do something we in fact did. "Not
        used" is the one claim true under all three, and it is already the
        card's own title above, so this sentence stays consistent with it rather
        than contradicting it. */}
        <p>
          We could not use your {familyList(blockedFamilies)}, so the figures
          below do not include them. This is not urgent: you can carry on as you
          are, or{" "}
          {/* A plain anchor, not next/link's soft navigation: `reviewHref`
              can carry the upload token that IS this journey's credential
              (see the token page's own "Check what we found" link), and a
              document navigation is what keeps a resident Meta Pixel off it. */}
          <a href={reviewHref} className="underline">
            send them to us again
          </a>{" "}
          and we will add them in.
        </p>
      </CardContent>
    </Card>
  );
}
