"use client";

/**
 * "Your return is ready — how do you want to file?" (client island).
 *
 * Shown once POST /api/prepared-return has VALIDATED and prepared the return, never before.
 * That ordering is the point: the route is the authoritative gate, so a choice screen rendered
 * ahead of the server's answer would offer two routes for a return the server then refuses (a
 * blocking TR2 answer, turnover at or above the short-form limit, a net loss).
 *
 * The two deadlines are the whole reason this screen exists — paper closes on 31 October,
 * online runs to the following 31 January — so each card carries its own, WITH ITS YEAR, from
 * config/hmrc-boxes.ts. Never a literal here and never a clock: this branch opens the
 * November-to-January season, so an unyeared "31 October" is a deadline that has already
 * passed sitting next to a live Download button, and a subbie who follows it files late.
 *
 * PRESENTATIONAL ONLY: it holds no figures, makes no request, and never sees the personal
 * details. The parent owns both actions.
 */

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";

export function FilingRouteChoice({
  taxYear,
  onFileOnline,
  onDownloadPdf,
  downloading,
  error,
  onBack,
}: {
  taxYear: string;
  /** Show the box-by-box handover. No request — the rows are already loaded. */
  onFileOnline: () => void;
  /** Re-POST with `?format=pdf` and download it. */
  onDownloadPdf: () => void;
  downloading: boolean;
  /** A failed PDF download. Shown without disabling the online route — the two routes fail independently. */
  error: string | null;
  /**
   * Return to the prepare-return form. Optional so a caller without a way back (there
   * isn't one today) can render this screen unchanged. A subbie who spots a mistake in
   * their UTR/NI/address has no other route back to it — a reload lands them on the
   * declaration gate instead (`clampStep` never restores `prepare_return`), which would
   * make them re-confirm the declaration and re-type every field.
   */
  onBack?: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        {/* Decorative brandmark — aria-hidden, since the heading states the same thing. */}
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full">
          <Check aria-hidden className="size-7" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-2xl font-bold">
          Your {taxYear} return is ready
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Two ways to get it to HMRC. Either way you check it and you file it —
          we don&apos;t file on your behalf.
        </p>
      </div>

      <ul className="mt-6 grid gap-3">
        {/* Online first: it is the later deadline and the one most subbies can still meet. */}
        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">
              File it online yourself
            </ItemTitle>
            {/* "Every figure for your self-employment pages", not "every figure": the
                handover covers the SA103S section we prepared, and a return has boxes we
                never touch — the repayment bank details among them (OnlineHandoverView
                says so on the list itself). Promising the whole return would leave a subbie
                believing anything absent from the list is a box HMRC won't ask about. */}
            <ItemDescription className="text-xs">
              We show you every figure for your self-employment pages and which
              box it goes in. You type them into your own HMRC account. Deadline{" "}
              <strong>{SA_ONLINE_FILING_DEADLINE}</strong>.
            </ItemDescription>
          </ItemContent>
          <ItemFooter>
            {/* `cta`, not `block`: this is a filled action, and `block`'s `p-0` would
                collapse it to the height of its own text. See the size's comment. */}
            <Button
              type="button"
              size="lg"
              className="w-full"
              onClick={onFileOnline}
            >
              Show me my figures
            </Button>
          </ItemFooter>
        </Item>

        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">
              Print it and post it
            </ItemTitle>
            {/* The closing clause is the one line on this screen that can stop a subbie
                filing late: the paper deadline is the EARLIER of the two, and past it the
                only route that is still on time is online. Worded as "counts as late", NOT
                "HMRC won't accept it" — HMRC does accept a late paper return, it just
                penalises it, and overstating that would be a second false claim in place of
                the first. Says what changes rather than when to give up: we cannot know when
                they will actually post, so the card keeps its Download button either way. */}
            <ItemDescription className="text-xs">
              We fill in the official SA100 and SA103S for you to check, sign
              and post. Deadline <strong>{SA_PAPER_FILING_DEADLINE}</strong> —
              after that a posted return counts as late, so you&apos;d need to
              file online instead.
            </ItemDescription>
          </ItemContent>
          <ItemFooter className="flex-col items-stretch gap-2">
            {/* `cta`, not `block`: an outlined action paints a border, and `block`'s `p-0`
                would draw it around zero padding. `cta`'s gap-2 also spaces the spinner. */}
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full"
              onClick={onDownloadPdf}
              disabled={downloading}
            >
              {/* Spinner PLUS text, as every other pending button in this repo does
                  (ContactForm, CaptureStep, DeclarationGate, and the submit button on the
                  parent form). A bare spinner collapses the accessible name to the
                  Spinner's "Loading" and drops the label for sighted users too — and the
                  Worker fills an 11-page PDF, so this state is on screen for seconds. */}
              {downloading ? (
                <>
                  <Spinner />
                  Preparing your PDF…
                </>
              ) : (
                "Download my return (PDF)"
              )}
            </Button>
            {error && <FieldError className="font-medium">{error}</FieldError>}
          </ItemFooter>
        </Item>
      </ul>

      {/* Same subtle-link/block shape as the "Back" control everywhere else in
          components/file-help/ (see OnlineHandover.tsx, HmrcBoxGuide.tsx). */}
      {onBack && (
        <Button
          type="button"
          variant="subtle-link"
          size="block"
          onClick={onBack}
          className="mt-3"
        >
          Back
        </Button>
      )}
    </div>
  );
}
