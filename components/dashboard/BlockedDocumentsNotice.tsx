import { InfoIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { BlockedFamily } from "@/lib/bank-statements/parsed-status";

export interface BlockedDocumentsNoticeProps {
  /**
   * Document families `assessBatchForGrouping` could not use, straight off
   * `CaseProposals.blockedFamilies` — never a count of failed files, so this
   * can never disagree with what was actually left out of the figures shown
   * beside it.
   */
  blockedFamilies: readonly BlockedFamily[];
  /** Where the remedy link returns the subbie to upload. */
  reviewHref: string;
}

/**
 * What the subbie should actually DO, which differs by reason.
 *
 * ⛔ "SEND THEM AGAIN" IS WRONG FOR TWO OF THE THREE REASONS, and telling
 * someone to repeat an action that cannot work is its own kind of untruth.
 * Only `unreadable` means a file itself failed, where re-sending a better copy
 * is the fix. `broken` and `period_unreadable` mean every file was read and
 * reconciled perfectly and only the month-to-month join failed, so the subbie
 * already holds those documents and re-uploading them changes nothing: what is
 * missing is a month we have never seen, or two statements covering the same
 * days. Sending them back to the upload page with the same files is how a
 * product feels broken even when every sentence on the screen is true.
 */
type Remedy = "resend" | "find_missing_month" | "held" | "held_mixed" | "both";

function remedyFor(families: readonly BlockedFamily[]): Remedy {
  if (families.every((family) => family.reason === "held")) return "held";
  if (families.some((family) => family.reason === "held")) {
    return "held_mixed";
  }
  const isChainGap = (family: BlockedFamily) =>
    family.reason === "broken" || family.reason === "period_unreadable";
  if (families.every(isChainGap)) return "find_missing_month";
  if (families.every((family) => family.reason === "unreadable")) {
    return "resend";
  }
  // One family could not be read and another did not join up. Name both
  // actions rather than picking whichever happens to be listed first.
  return "both";
}

/** The sentence before the link, and the link's own words. */
const REMEDY_COPY: Record<Remedy, { lead: string; link: string }> = {
  resend: {
    lead: "This is not urgent: you can carry on as you are, or",
    link: "send them to us again",
  },
  find_missing_month: {
    lead: "That usually means a month is missing rather than anything being wrong with what you sent. You can carry on as you are, or",
    link: "send us the month we have not seen",
  },
  held: {
    lead: "You chose to carry on without them. You can leave them out, or",
    link: "send them later",
  },
  held_mixed: {
    lead: "Some were held at your request and others need another document. You can carry on as you are, or",
    link: "send us what is missing",
  },
  both: {
    lead: "Some could not be read, and some look like a month is missing. You can carry on as you are, or",
    link: "send us what is missing",
  },
};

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

  const remedy = remedyFor(blockedFamilies);
  const allHeld = remedy === "held";

  return (
    <Alert role="note" className="p-4">
      <InfoIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <AlertTitle className="text-base">
        {allHeld
          ? "Documents held out of this review"
          : "Some of your documents could not be used"}
      </AlertTitle>
      <AlertDescription className="text-pretty">
        {/* "COULD NOT USE" — DELIBERATELY NOT "COULD NOT CHECK" OR "COULD NOT
        READ". Only ONE of `BlockedFamily`'s three reasons (`unreadable`) means a
        file itself could not be read or checked; the other two (`broken`,
        `period_unreadable`) mean every file in the family reconciled fine and
        only the month-to-month chain failed to join — for those, "we could not
        check" would tell a subbie we could not do something we in fact did. "Not
        used" is the one claim true under all three, and it is already the
        card's own title above, so this sentence stays consistent with it rather
        than contradicting it. */}
        {/* ⛔ AND THE REMEDY DIFFERS BY REASON. "Send them again" only helps
        when a file itself failed. On a chain gap the subbie already holds every
        document we have, so re-uploading them changes nothing: what is missing
        is a month we have never seen. Sending someone to repeat an action that
        cannot work is how a product feels broken while every sentence on the
        screen stays true. See `remedyFor`. */}
        <p>
          {allHeld
            ? `The ${familyList(blockedFamilies)} are left out of the figures below.`
            : `We could not use your ${familyList(blockedFamilies)}, so the figures below do not include them.`}{" "}
          {REMEDY_COPY[remedy].lead}{" "}
          {/* A plain anchor, not next/link's soft navigation: `reviewHref`
              can carry the upload token that IS this journey's credential
              (see the token page's own "Check what we found" link), and a
              document navigation is what keeps a resident Meta Pixel off it. */}
          <a href={reviewHref} className="underline">
            {REMEDY_COPY[remedy].link}
          </a>{" "}
          and we will add them in.
        </p>
      </AlertDescription>
    </Alert>
  );
}
