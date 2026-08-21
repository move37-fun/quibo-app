"use client";

/**
 * Box-by-box ONLINE handover (client island) — the figures the subbie types into their own
 * HMRC account, reached from FilingRouteChoice after the return has been prepared.
 *
 * PRESENTATIONAL ONLY: it renders the rows `onlineHandoverFrom` produced and decides nothing.
 * No figure is computed here, and no box number is written here — both arrive in the rows.
 *
 * WHY THIS EXISTS ALONGSIDE THE PDF. Paper filing closes on 31 October; online filing runs to
 * the following 31 January (both dated, from config/hmrc-boxes.ts). Handing over the figures is
 * what opens the November-to-January season without an HMRC integration, and the customer still
 * files — so Quibo stays software rather than an agent.
 *
 * SCOPE, STATED ON THE SCREEN: this list is the self-employment section, not the whole return.
 * The repayment bank details the subbie may have typed into the prepare-return form are NOT
 * here — they are SA100 boxes 4–7, and the handover payload deliberately carries no bank
 * detail at all (see the allow-list in lib/filing/online-handover.ts) — so the copy tells them
 * to enter those in HMRC's own journey rather than leaving the refund destination unmentioned.
 *
 * Mirrors HmrcBoxGuide's row layout so the two box surfaces read as one design language.
 */

import { ReceiptText } from "lucide-react";
import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
  ItemTitle,
} from "@/components/ui/item";
import { SA_ONLINE_FILING_DEADLINE } from "@/config/hmrc-boxes";
import type { HandoverRow, OnlineHandover } from "@/lib/filing/online-handover";

/** HMRC's own sign-in page for filing a Self Assessment return. */
const HMRC_SIGN_IN_URL =
  "https://www.gov.uk/log-in-file-self-assessment-tax-return";

export function OnlineHandoverView({
  handover,
  onBack,
}: {
  handover: OnlineHandover;
  onBack: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        {/* Decorative brandmark — aria-hidden, since the heading names the screen. */}
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full">
          <ReceiptText aria-hidden className="size-7" />
        </span>
        <h2 className="mt-4 text-2xl font-bold">
          Your figures for HMRC online
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Sign in to your HMRC account and work down this list for the
          self-employment part of your {handover.taxYear} return. Filing online
          gives you until <strong>{SA_ONLINE_FILING_DEADLINE}</strong> — we
          don&apos;t file it for you, you stay in control.
        </p>
      </div>

      {/* No fabricated lead time: we have no verified figure for how long an HMRC online
          account takes to set up, so the copy warns without inventing a number. */}
      <div className="border-border bg-muted mt-4 rounded-2xl border p-4 text-sm">
        <p className="font-semibold">
          You&apos;ll need your HMRC online account
        </p>
        <p className="text-muted-foreground mt-1">
          If you haven&apos;t set one up yet, start that first — it isn&apos;t
          instant, so don&apos;t leave it to the last week.
        </p>
        <a
          href={HMRC_SIGN_IN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block font-semibold underline decoration-dotted underline-offset-4"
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

      {/* THE REFUND DESTINATION, which nothing else on this screen accounts for. A subbie who
          filled in the optional bank block on the prepare-return form had it validated, sent
          with the request, and then dropped by the handover's PII allow-list — those are SA100
          boxes 4 to 7, not the self-employment pages this list covers. Without this line the
          most important box to them looks handled, and they file with no repayment details.
          Their own account details are deliberately NOT restated: this screen holds none. */}
      <div className="border-border bg-muted mt-6 rounded-2xl border p-4 text-sm">
        <p className="font-semibold">Where your refund goes</p>
        <p className="text-muted-foreground mt-1">
          This list is the self-employment part of your return. HMRC asks
          separately where to send your refund — your bank or building society
          name, the account holder&apos;s name, the sort code and the account
          number. Type those in when HMRC&apos;s own questions reach them.
        </p>
      </div>

      <p className="text-muted-foreground mt-5 text-center text-xs">
        Check every figure against your own records before you submit. HMRC
        works out the tax itself once your boxes are in.
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onBack}
        className="mt-6"
      >
        Back
      </Button>
    </div>
  );
}

/** One row. `render={<li />}` is load-bearing — see HmrcBoxGuide's BoxRow. */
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
            Leave this box empty — the form only wants it filled in if you made
            a profit.
          </p>
        ) : null}
      </ItemFooter>
    </Item>
  );
}
