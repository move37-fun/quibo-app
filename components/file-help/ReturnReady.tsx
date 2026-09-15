"use client";

/**
 * "Your return is ready" — ONE page carrying everything the subbie needs (client island).
 *
 * Shown once POST /api/prepared-return has VALIDATED and prepared the return, never before.
 * That ordering is the point: the route is the authoritative gate, so this screen rendered
 * ahead of the server's answer would offer a return the server then refuses (a blocking TR2
 * answer, turnover at or above the short-form limit, a net loss).
 *
 * ⚠️ THIS WAS TWO SCREENS BEHIND A FORK UNTIL 9 SEP 2026 — `FilingRouteChoice` asked
 * print-or-online, and only then did one of `OnlineHandoverView` / the PDF download appear.
 * Rich's page 8 of 4 September asks for the opposite: "Then they go to page with everything
 * in it - hmrc form with hmrc link + download". So both routes now sit on this one screen and
 * the choice screen is gone. Do not reintroduce the fork without taking it back to Rich.
 *
 * BOTH DEADLINES, EACH WITH ITS YEAR, from config/hmrc-boxes.ts — never a literal here and
 * never a clock. Paper closes 31 October and online runs to the following 31 January, so this
 * page opens the November-to-January season; an unyeared "31 October" would be a deadline that
 * has already passed sitting next to a live Download button, and a subbie who followed it would
 * file late. Putting the two side by side is the strongest argument for one page: the fork made
 * a subbie pick a route before either deadline was on screen together.
 *
 * PRESENTATIONAL ONLY: it renders the rows `onlineHandoverFrom` produced and decides nothing.
 * No figure is computed here and no box number is written here — both arrive in the rows. It
 * holds no personal details; the parent owns the download action.
 *
 * SCOPE, STATED ON THE SCREEN: the box list is the self-employment section, not the whole
 * return. The repayment bank details the subbie may have typed into the prepare-return form are
 * NOT here — they are SA100 boxes 4–7, and the handover payload deliberately carries no bank
 * detail at all (see the allow-list in lib/filing/online-handover.ts) — so the copy tells them
 * to enter those in HMRC's own journey rather than leaving the refund destination unmentioned.
 */

import { Check, Download, ReceiptText } from "lucide-react";
import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";
import type { HandoverRow, OnlineHandover } from "@/lib/filing/online-handover";

/** HMRC's own sign-in page for filing a Self Assessment return. */
const HMRC_SIGN_IN_URL =
  "https://www.gov.uk/log-in-file-self-assessment-tax-return";

export function ReturnReadyView({
  handover,
  onDownloadPdf,
  downloading,
  downloadError,
  onSignInToHmrc,
  onBack,
}: {
  handover: OnlineHandover;
  /** Re-POST with `?format=pdf` and download it. Owned by the parent. */
  onDownloadPdf: () => void;
  downloading: boolean;
  /**
   * A failed PDF download. Shown against the download action alone — the two routes fail
   * independently, so a Worker hiccup filling 11 pages must not take the box list with it.
   */
  downloadError: string | null;
  /**
   * The subbie is heading for HMRC's own site to file online.
   *
   * This is what carries the `filing_route_chosen` "online" signal now the fork is gone.
   * It used to fire on the choice screen's "Show me my figures" button; with both routes on
   * one page there is no such click, and following the sign-in link is the honest equivalent
   * — INTENT to file that way, reported before anything is filed, exactly as the download
   * click reports intent before the PDF resolves. Optional, like the parent's own listener.
   */
  onSignInToHmrc?: () => void;
  onBack: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        {/* Decorative brandmark — aria-hidden, since the heading states the same thing. */}
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full">
          <Check aria-hidden className="size-7" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-2xl font-bold">
          Your {handover.taxYear} return is ready
        </h2>
        {/* Software, not agent — the one claim on this page we must never soften. */}
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Two ways to get it to HMRC, both below. Either way you check it and
          you file it. We don&apos;t file on your behalf.
        </p>
      </div>

      {/* ROUTE 1 — the filled official forms. First because it is the tangible thing we
          produced and the deadline that runs out first. */}
      <div className="border-border mt-6 rounded-2xl border p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <Download aria-hidden className="size-4" />
          Print it and post it
        </h3>
        {/* The closing clause is the one line on this page that can stop a subbie filing
            late: the paper deadline is the EARLIER of the two, and past it the only route
            still on time is online. Worded as "counts as late", NOT "HMRC won't accept it" —
            HMRC does accept a late paper return, it just penalises it, and overstating that
            would swap one false claim for another. Says what changes rather than when to give
            up: we cannot know when they will actually post, so the button stays either way. */}
        <p className="text-muted-foreground mt-1 text-xs">
          We fill in the official SA100 and SA103S for you to check, sign and
          post. Deadline <strong>{SA_PAPER_FILING_DEADLINE}</strong>. After that
          a posted return counts as late, so you&apos;d need to file online
          instead.
        </p>
        <div className="mt-3 flex flex-col items-stretch gap-2">
          {/* Spinner PLUS text, as every other pending button in this repo does. A bare
              spinner collapses the accessible name to the Spinner's "Loading" and drops the
              label for sighted users too — and the Worker fills an 11-page PDF, so this
              state is on screen for seconds. */}
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={onDownloadPdf}
            disabled={downloading}
          >
            {downloading ? (
              <>
                <Spinner />
                Preparing your PDF…
              </>
            ) : (
              "Download my return (PDF)"
            )}
          </Button>
          {downloadError && (
            <FieldError className="font-medium">{downloadError}</FieldError>
          )}
        </div>
      </div>

      {/* ROUTE 2 — file online, with HMRC's own sign-in link. No fabricated lead time: we
          have no verified figure for how long an HMRC online account takes to set up, so the
          copy warns without inventing a number. */}
      <div className="border-border bg-muted mt-3 rounded-2xl border p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <ReceiptText aria-hidden className="size-4" />
          File it online yourself
        </h3>
        {/* "every figure for your self-employment pages", not "every figure": the handover
            covers the SA103S section we prepared, and a return has boxes we never touch — the
            repayment bank details among them. Promising the whole return would leave a subbie
            believing anything absent from the list is a box HMRC won't ask about. */}
        <p className="text-muted-foreground mt-1 text-xs">
          Work down the figures below for the self-employment part of your{" "}
          {handover.taxYear} return and type them into your own HMRC account.
          Filing online gives you until{" "}
          <strong>{SA_ONLINE_FILING_DEADLINE}</strong>.
        </p>
        <p className="mt-2 text-xs font-semibold">
          You&apos;ll need your HMRC online account
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          If you haven&apos;t set one up yet, start that first. It isn&apos;t
          instant, so don&apos;t leave it to the last week.
        </p>
        {/* Reports the "online" route BEFORE the new tab opens, so the signal survives the
            subbie never coming back to this one. Intent, not a filed return. */}
        <a
          href={HMRC_SIGN_IN_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onSignInToHmrc}
          className="mt-2 inline-block text-xs font-semibold underline decoration-dotted underline-offset-4"
        >
          Sign in to HMRC
        </a>
      </div>

      {handover.business.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-bold uppercase tracking-widest">
            About your business
          </h3>
          <ul className="mt-3 grid gap-3">
            {handover.business.map((row) => (
              <HandoverRowItem key={row.box} row={row} />
            ))}
          </ul>
        </>
      )}

      <h3 className="mt-6 text-sm font-bold uppercase tracking-widest">
        Your figures
      </h3>
      <ul className="mt-3 grid gap-3">
        {handover.figures.map((row) => (
          <HandoverRowItem key={row.box} row={row} />
        ))}
      </ul>

      {/* THE REFUND DESTINATION, which nothing else on this page accounts for. A subbie who
          filled in the optional bank block on the prepare-return form had it validated, sent
          with the request, and then dropped by the handover's PII allow-list — those are SA100
          boxes 4 to 7, not the self-employment pages this list covers. Without this line the
          most important box to them looks handled, and they file with no repayment details.
          Their own account details are deliberately NOT restated: this screen holds none. */}
      <div className="border-border bg-muted mt-6 rounded-2xl border p-4 text-sm">
        <p className="font-semibold">Where your refund goes</p>
        <p className="text-muted-foreground mt-1">
          This list is the self-employment part of your return. HMRC asks
          separately where to send your refund: your bank or building society
          name, the account holder&apos;s name, the sort code and the account
          number. Type those in when HMRC&apos;s own questions reach them.
        </p>
      </div>

      <p className="text-muted-foreground mt-5 text-center text-xs">
        Check every figure against your own records before you submit. HMRC
        works out the tax itself once your boxes are in.
      </p>

      {/* Same subtle-link/block shape as the "Back" control everywhere else in
          components/file-help/ (see PrepareReturnForm.tsx). A subbie who spots a mistake in their
          UTR/NI/address has no other route back to the form — a reload lands them on the
          declaration gate instead (`PreparedReturnFlow` keeps `confirmed` and `pane` as local
          component state, never restored from a URL or session, so a reload starts it over). */}
      <Button variant="subtle-link" onClick={onBack} className="w-full mt-6">
        Back
      </Button>
    </div>
  );
}

/** One row, rendered inside the `<ul>`s above — `render={<li />}` is load-bearing: an `Item` here must be a real `<li>` to be a valid list child. */
function HandoverRowItem({ row }: { row: HandoverRow }) {
  return (
    <Item render={<li />} variant="outline" className="rounded-2xl p-4">
      <ItemHeader className="items-baseline gap-3">
        <ItemTitle className="text-sm font-bold">Box {row.box}</ItemTitle>
        {row.action.kind !== "blank" && (
          <span className="text-lg font-bold tabular-nums">
            {row.action.display}
          </span>
        )}
      </ItemHeader>

      <ItemContent className="gap-1">
        <ItemTitle className="text-sm font-semibold">{row.label}</ItemTitle>
        {row.hint && (
          <ItemDescription className="text-xs">{row.hint}</ItemDescription>
        )}
      </ItemContent>

      <ItemFooter className="flex-col items-stretch gap-2">
        {row.action.kind === "copy" ? (
          <CopyFigureButton value={row.action.copyValue} />
        ) : row.action.kind === "blank" ? (
          <p className="text-muted-foreground text-xs font-semibold">
            Leave this box empty: the form only wants it filled in if you made a
            profit.
          </p>
        ) : null}
      </ItemFooter>
    </Item>
  );
}
