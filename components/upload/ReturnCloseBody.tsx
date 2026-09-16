"use client";

/**
 * The close, as the subbie sees it: the return we prepared, then the card, then
 * the authorisation.
 *
 * ⛔ DELIBERATELY THIN. Everything about deciding WHO may authorise, WHAT the
 * figure is and WHETHER a card is needed happens on the server, in
 * `app/upload/[token]/return/page.tsx`, and arrives here as plain data. This
 * component owns exactly two things the server cannot do: fetching the preview
 * PDF into the page, and the authorise round trip (which is `AuthorizationFlow`'s
 * job, not a second copy of it).
 *
 * ⛔ `AuthorizationFlow` IS REUSED, NOT REIMPLEMENTED. Its entire coupling to the
 * signed-in dashboard was one prop, and Stage 4 replaced that prop with the
 * shared `CaseOwnership` discriminant. A second component that takes money would
 * be the last place in this product duplication belongs: the branch order (done,
 * needs-card, flagged, default), the second-check acknowledgement, the receipt
 * and the decline notice are all decisions that must not exist twice.
 *
 * ⚠️ THE PREVIEW IS FETCHED, NEVER SRC'D. `/api/upload/return-preview` is a POST,
 * because the token is a credential and a credential must never sit in a URL. So
 * there is no `<iframe src>` to write: the bytes are fetched, wrapped in an
 * object URL and revoked when this component goes away.
 */

import { useEffect, useState } from "react";
import { AuthorizationFlow } from "@/components/dashboard/AuthorizationFlow";
import { Card } from "@/components/ui/card";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { formatPence } from "@/lib/statement-parse/money";

/**
 * What the preview fetch has got to.
 *
 * TWO failure kinds, not one, because they need different sentences. `refused`
 * is the route's own 409: the figures are readable but this return cannot be
 * produced (turnover above the short form's ceiling, a net loss, a tax year we
 * hold no template for). Reloading will never change that, so the honest offer
 * is a person. `failed` is anything else, which a retry can genuinely fix.
 */
type PreviewState =
  | { kind: "loading" }
  | { kind: "ready"; url: string }
  | { kind: "refused" }
  | { kind: "failed" };

/**
 * Fetch the stamped preview and hand back an object URL for it.
 *
 * ⚠️ REVOKED ON UNMOUNT. An object URL pins the whole PDF in memory for the life
 * of the document, and this page is one a subbie moves back and forth on.
 */
function useReturnPreview(token: string): PreviewState {
  const [state, setState] = useState<PreviewState>({ kind: "loading" });

  useEffect(() => {
    let canceled = false;
    let created: string | null = null;

    (async () => {
      try {
        const res = await fetch("/api/upload/return-preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // The shared ownership discriminant, exactly as every other
          // token-capable route takes it. No lead id: there is nothing here for
          // a caller to assert.
          body: JSON.stringify({ ownership: { kind: "token", token } }),
        });
        if (!res.ok) {
          if (!canceled) {
            setState({ kind: res.status === 409 ? "refused" : "failed" });
          }
          return;
        }
        const blob = await res.blob();
        if (canceled) return;
        created = URL.createObjectURL(blob);
        setState({ kind: "ready", url: created });
      } catch {
        if (!canceled) setState({ kind: "failed" });
      }
    })();

    return () => {
      canceled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [token]);

  return state;
}

/**
 * The preview panel.
 *
 * Four states, and the copy has to be true in all of them. Neither failure
 * branch claims the figures are wrong, because they are not: the document could
 * not be produced, the case is fine.
 */
function ReturnPreview({ preview }: { preview: PreviewState }) {
  return (
    <Card className="rounded-3xl p-5 sm:p-6" data-slot="return-preview">
      <h2 className="text-2xl font-bold">Your return, ready to check</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Every page is stamped while this is a preview. Nothing has been signed
        and nothing has been posted.
      </p>

      {preview.kind === "loading" && (
        <p
          data-slot="preview-loading"
          className="text-muted-foreground mt-4 text-sm"
        >
          Getting your return ready to look at…
        </p>
      )}

      {preview.kind === "failed" && (
        <p data-slot="preview-failed" className="text-destructive mt-4 text-sm">
          We couldn&apos;t produce your return just now. Nothing you&apos;ve
          answered has been lost. Please reload this page to try again.
        </p>
      )}

      {preview.kind === "refused" && (
        <div data-slot="preview-refused" className="mt-4 text-sm">
          <p>
            Your return needs one of us to look at it before it can be finished.
            Nothing you&apos;ve answered has been lost.
          </p>
          <p className="mt-2">
            {/* A real control. Telling someone to get in touch with nothing to
                press is the defect this journey removed from four screens on 15
                Sep 2026. */}
            <a href="/contact" className="underline">
              Get in touch
            </a>{" "}
            and we will pick it up with you.
          </p>
        </div>
      )}

      {preview.kind === "ready" && (
        <>
          {/*
            `<object>` rather than `<iframe>`: a browser with no built-in PDF
            viewer renders the fallback inside it instead of an empty white box,
            and the fallback is a real control rather than an apology.
          */}
          <object
            data={preview.url}
            type="application/pdf"
            aria-label="Your prepared tax return"
            className="mt-4 h-[70vh] w-full rounded-2xl border"
          >
            <p className="text-sm">
              Your browser can&apos;t show PDFs on the page.{" "}
              <a
                href={preview.url}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Open your return in a new tab
              </a>
              .
            </p>
          </object>
          <p className="mt-3 text-sm">
            <a
              data-slot="preview-new-tab"
              href={preview.url}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Open your return in a new tab
            </a>
          </p>
        </>
      )}
    </Card>
  );
}

/**
 * The close.
 *
 * Every decision below arrives as plain data, decided server-side.
 * ⛔ NO FUNCTION CROSSES THE SERVER/CLIENT BOUNDARY into this component, not
 * even a no-op arrow: that throws as the masked React error #441, which neither
 * `tsc` nor the jsdom suite can see.
 */
export function ReturnCloseBody({
  token,
  result,
  applied,
  flags,
  needsCard,
  feePence,
  alreadyAuthorized,
}: {
  token: string;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  /** Billing eligible and no mandate yet. Decided server-side. */
  needsCard: boolean;
  /**
   * The fee already resolved onto this person's saved mandate, in pence, or
   * null when there is none to name.
   *
   * ⚠️ THE STORED AMOUNT, NEVER A RE-DERIVED ONE. It is read off the payment row
   * the charge will actually bill, through `feeToShowPence`, so the figure named
   * here cannot differ from the figure taken.
   */
  feePence: number | null;
  alreadyAuthorized: boolean;
}) {
  const preview = useReturnPreview(token);

  /**
   * ⛔ NOTHING THAT TAKES MONEY RENDERS UNTIL THE RETURN IS ON SCREEN.
   *
   * This page's server-side gate refuses wherever `POST /api/dashboard/authorize`
   * refuses, but the PREVIEW route refuses in three further places the figure
   * itself cannot show: turnover at or above the short form's ceiling, a net
   * loss, and a tax year we hold no template for. A subbie can therefore pass
   * every gate the page checks and still be someone whose return we cannot
   * produce — and offering them a card there would take a fee for a document
   * `/api/prepared-return` then refuses, which is the precise failure the
   * preview exists to prevent.
   *
   * An ALREADY-AUTHORISED case is the exception, and it must be: they have paid,
   * and hiding the acknowledgement of a payment because a document failed to
   * render would be the worse error by a distance.
   */
  const canClose = preview.kind === "ready" || alreadyAuthorized;

  return (
    <div className="flex flex-col gap-6">
      <ReturnPreview preview={preview} />

      {canClose && (
        <>
          {/*
            THE PRICE AT THE MOMENT OF THE CLICK.

            ⚠️ WHY THIS LINE EXISTS RATHER THAN `AuthorizationFlow`'s OWN
            `savedFeePence`. That prop renders a priced button reading "Pay £X
            and see my form", which is true on the dashboard because authorising
            there reveals a link to the clean return. It is not true here: until
            the token journey grows its own declaration and identity step,
            authorising leads to "we'll be in touch", so a button promising the
            form would instruct something this screen gives no way to do. The
            protection `savedFeePence` was built for is that a customer holding a
            mandate saw NO price at the click that moves their money, and that
            protection is what this sentence carries instead.

            The trigger wording is deliberately the same one the mandate text and
            Terms §3 use. If one changes, they all change.
          */}
          {!alreadyAuthorized && !needsCard && feePence !== null && (
            <p data-slot="fee-at-authorise" className="text-sm">
              We&apos;ll take the {formatPence(feePence)} one-off fee from your
              saved card once we hand you your completed return to file with
              HMRC.
            </p>
          )}

          <AuthorizationFlow
            // The token is the whole proof. The route resolves the lead from it
            // server-side, so nothing here names a case.
            ownership={{ kind: "token", token }}
            result={result}
            applied={applied}
            flags={flags}
            needsCard={needsCard}
            alreadyAuthorized={alreadyAuthorized}
            // ⛔ NULL ON PURPOSE, twice over. `savedFeePence` is withheld for the
            // reason given above, and `preparedReturnHref` because the clean
            // return is not reachable from this journey yet: linking the
            // dashboard's copy would send an unsigned-in subbie to a sign-in wall.
            savedFeePence={null}
            preparedReturnHref={null}
          />
        </>
      )}
    </div>
  );
}
