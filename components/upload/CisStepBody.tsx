import { Check } from "lucide-react";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { CisStatementUploadForm } from "@/components/cis-documents/CisStatementUploadForm";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CisSkipButton } from "@/components/upload/CisSkipButton";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import type { ResolveTokenResult } from "@/lib/cis-documents/store";
import type { JourneyRailModel } from "@/lib/journey/stations";

// Friendly, reassuring panel for an expired or already-used link (not a 404 — the link
// was real, so we explain rather than alarm). A genuinely unknown token 404s instead.
//
// ⛔ BOTH PANELS ASK THE SUBBIE TO CONTACT US, SO BOTH MUST GIVE THEM A WAY TO.
// "Ask Quibo for a fresh one" and "just message Quibo" were the only instructions on
// these screens and there was nothing to press, on the two states a subbie reaches
// precisely when they are trying to get back into a claim that already holds their
// documents. The link is built in here rather than passed in, so a third panel added
// later cannot forget it.
function MessagePanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
      {/* Decorative brandmark — aria-hidden, since {title} states the outcome. */}
      <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
        <Check aria-hidden className="size-5" strokeWidth={3} />
      </span>
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        {body}
      </p>
      {/* A PLAIN ANCHOR, NEVER <Link>, for the same reason every other navigation on
          this page is one: the /upload path IS a credential, and only a document
          navigation guarantees a resident fbevents.js does not carry it onward as a
          referrer. */}
      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
        <a href="/contact" className="underline">
          Get in touch
        </a>{" "}
        and we will sort it out.
      </p>
    </div>
  );
}

/**
 * Everything the CIS step renders below the navbar.
 *
 * EXTRACTED FROM `app/upload/[token]/page.tsx` ON 15 SEP 2026 so both the
 * flag-off index page (still the CIS station while `TOKEN_JOURNEY_STEPPED` is
 * off) and the flag-on `/upload/[token]/cis` route mount ONE definition rather
 * than two copies that drift. The caller keeps token resolution, the artefact
 * read and the rail construction, and hands the results down: this component
 * is pure presentation.
 *
 * `stepped` gates only the skip control below — new UI this step adds, with no
 * equivalent on the index page before the stepped journey existed.
 */
export function CisStepBody({
  token,
  status,
  stations,
  stepped,
  cisDocumentsReceived,
  statementBatchReceived = false,
  taxYear = null,
  reviewHref,
}: {
  token: string;
  status: ResolveTokenResult["status"];
  stations: JourneyRailModel[] | null;
  stepped: boolean;
  /**
   * Whether either CIS arrival marker has fired for this case.
   *
   * ⚠️ FALSE WHEN UNKNOWN, AND THAT DIRECTION IS DELIBERATE. An unreadable
   * artefact read must still leave a subbie who genuinely has nothing to send
   * a way past this step; withholding the control on a failed read would
   * strand exactly the person it was built for. Showing it to someone who has
   * already sent statements is the milder failure.
   */
  cisDocumentsReceived: boolean;
  statementBatchReceived?: boolean;
  taxYear?: string | null;
  reviewHref?: string;
}) {
  if (stepped) {
    return (
      <>
        <section className="relative">
          <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
            <Badge
              variant="outline"
              className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
            >
              Secure upload
            </Badge>
            <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
              Send us your paperwork
            </h1>
            <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
              Send what you have for the tax year. Photos are welcome as well as
              PDFs, and every file helps us find the costs that count.
            </p>
            <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm">
              Nothing is lost if you stop. Come back to this link any time.
            </p>
          </div>
        </section>

        <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
          {stations && (
            <div className="mb-10">
              <JourneyRail stations={stations} />
            </div>
          )}

          {status !== "expired" && (
            <div className="mb-10">
              <ParseProgressList
                token={token}
                taxYear={taxYear}
                documentUploadHref={`/upload/${encodeURIComponent(token)}/cis#bank-statements`}
              />
            </div>
          )}

          {status === "expired" ? (
            <MessagePanel
              title="This link has expired"
              body={`For your security, upload links last ${UPLOAD_TOKEN_TTL_DAYS} days.`}
            />
          ) : (
            <div className="space-y-6">
              <section
                aria-labelledby="cis-lane-heading"
                className="border-border bg-card rounded-2xl border p-5 sm:p-6"
              >
                <h2 id="cis-lane-heading" className="text-xl font-semibold">
                  CIS statements
                </h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  These show what each contractor paid you and deducted for tax.
                </p>
                <div className="mt-5">
                  {status === "valid" ? (
                    <>
                      <CisStatementUploadForm
                        ownership={{ kind: "token", token }}
                        doneHref={`/upload/${encodeURIComponent(token)}/cis#bank-statements`}
                      />
                      {!cisDocumentsReceived && (
                        <div className="mt-4 text-center">
                          <CisSkipButton
                            token={token}
                            nextHref={`/upload/${encodeURIComponent(token)}/cis#bank-statements`}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-sm font-medium">
                      We already have your CIS submission.
                    </p>
                  )}
                </div>
              </section>

              <section
                id="bank-statements"
                aria-labelledby="statement-lane-heading"
                className="border-border bg-card scroll-mt-4 rounded-2xl border p-5 sm:p-6"
              >
                <h2
                  id="statement-lane-heading"
                  className="text-xl font-semibold"
                >
                  Bank and card statements
                </h2>
                <div className="text-muted-foreground mt-2 grid gap-3 text-sm sm:grid-cols-2">
                  <p>
                    <strong className="text-foreground block font-semibold">
                      Bank statements
                    </strong>
                    These show the day-to-day costs paid from your work
                    accounts.
                  </p>
                  <p>
                    <strong className="text-foreground block font-semibold">
                      Card statements
                    </strong>
                    Send these too if you use a credit card for work spending.
                  </p>
                </div>
                <div className="mt-5">
                  <StatementUploadForm
                    ownership={{ kind: "token", token }}
                    nextHref={statementBatchReceived ? undefined : reviewHref}
                    nextLabel="That's everything I've got"
                  />
                </div>
                {statementBatchReceived && reviewHref && (
                  <div className="mt-5 text-center">
                    <Button render={<a href={reviewHref} />}>
                      {"That's everything I've got"}
                    </Button>
                  </div>
                )}
              </section>
            </div>
          )}

          <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
            Your details are encrypted and only used to check your CIS refund.
            Never share this link with anyone else.
          </p>
        </section>
      </>
    );
  }

  return (
    <>
      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure upload
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your CIS documents
          </h1>
          {/* ONE FAMILY PER PAGE since 14 Sep 2026. The bank statements moved to
              /upload/[token]/bank so the rail's two document stations each have
              a page of their own; the link itself is unchanged and still
              repeatable for the bank half. */}
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is your own private link. Start with your CIS statements: we
            ask for your bank statements on the next step.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {/* Above the forms on purpose: someone returning to this link is here to
            find out where their case stands, not to upload again. Absent
            entirely when the stations could not be established — see the null
            handling above. */}
        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {/*
          The per-file detail under the coarse stage: which statements we have read,
          how many payments we found, and how many merchants they grouped into. It is
          also where a subbie is told an AI does that reading and that the check is
          theirs — the upload consent line says only "store and check", so this
          screen carries the disclosure.

          GATED EXACTLY LIKE THE BANK-STATEMENT SECTION BELOW (`!== "expired"`), and
          NOT on `valid` alone. `resolveToken` reports `used` once the CIS submission
          is claimed, and that subbie — the one who has already handed over their
          identity and statements — is the likeliest person to be watching this. The
          route behind it resolves the lead through `findLeadForUnexpiredToken`,
          which deliberately ignores `submitted_at`, so it answers for a `used`
          token; gating the list on `valid` would have hidden it from precisely the
          person it was built for.

          It renders nothing at all until it has something true to say — including
          when no batch has been uploaded yet — so it needs no second state check.

          NO `nextHref`, DELIBERATELY: this mount is a panel, not a step. The rail's
          own "CIS documents" link and the "Next: send your bank statements" button
          below are this page's own onward routes, and the auto-advance effect
          `ParseProgressList` used to run on mount (removed 15 Sep 2026 — both
          production mounters already passed `autoAdvance={false}`, so its removal
          changed nothing live) would have bounced straight back out to /questions
          before either was ever seen.
        */}
        {status !== "expired" && (
          <div className="mb-10">
            <ParseProgressList token={token} />
          </div>
        )}

        {/*
          ⚠️ THE IDENTITY FORM IS GONE FROM HERE — 10 Sep 2026, and this is the change
          the whole redirect depends on. This page used to LEAD with
          `CisUploadForm`: UTR, NI number, date of birth, address. Every captured subbie
          now lands here immediately after giving their name and phone, so that form
          would have put the highest-friction question in the product at the highest-
          intent moment of the journey — and a subbie rarely has their UTR to hand.

          Identity is not deleted, it MOVED, and it moved to where the dashboard path
          already asks it: prepare-return, AFTER payment. Gabriel, 10 Sep 2026: "Save
          the UTR and National Insurance form for last to help convert users."

          ⛔ `CisUploadForm` ITSELF IS NOT DELETED. It is still the identity-bearing
          submission reached from the lead-form/WhatsApp journey, and it is the only
          thing that claims the token. Check its other call sites before touching it.
        */}
        {status === "valid" ? (
          <>
            {/* Files only, proved by the token: no identity, and the token is NOT
                spent, so this link keeps working and the subbie can come back to
                it.
                ⛔ NO `onDone`/`onSkip` — AND NOT BECAUSE THEY WOULD DO NOTHING.
                This file is a Server Component, and passing ANY function to a
                Client Component prop throws at render: "Event handlers cannot be
                passed to Client Component props". A no-op arrow is still a
                function, so `onDone={() => {}}` — exactly what used to sit here —
                500ed this page on every load, reaching the browser as the
                deliberately masked React error #441. It type-checks, and the jsdom
                tests render the form directly rather than across an RSC boundary,
                so neither tsc nor the suite could see it.

                Both props are optional for this reason. One page, so there is no
                next step to advance to and nothing to skip past: the form shows
                its own "Statements received" acknowledgement instead, and renders
                no skip control.

                `doneHref` is a STRING (never a callback) for the same RSC
                reason, so it crosses this boundary safely where `onDone`
                cannot. Only the stepped journey has a next step to advance
                to: the flag-off index page keeps the acknowledgement panel,
                because its own "Next" button below is the only way onward
                and navigating away from it would skip the page's own
                control. */}
            <CisStatementUploadForm
              ownership={{ kind: "token", token }}
              doneHref={
                stepped
                  ? `/upload/${encodeURIComponent(token)}/bank`
                  : undefined
              }
            />
            {/* THE SKIP CONTROL — gated on `stepped`, and now also withheld once the
                statements are actually here. It used to be a plain sibling of the form,
                so it survived the form swapping to its own acknowledgement and was still
                there on a later visit: a button offering to say "I have none" directly
                below a list of the twelve we hold (Gabriel, staging, 16 Sep 2026).
                `CisSkipButton` records `cis_skipped_at`, which is what lets the rail draw
                `passed_without_sending`; recording one against a case whose statements
                have arrived would make that marker lie. */}
            {stepped && !cisDocumentsReceived && (
              <div className="mt-4 text-center">
                <CisSkipButton
                  token={token}
                  nextHref={`/upload/${encodeURIComponent(token)}/bank`}
                />
              </div>
            )}
          </>
        ) : status === "expired" ? (
          <MessagePanel
            title="This link has expired"
            body={`For your security, upload links last ${UPLOAD_TOKEN_TTL_DAYS} days.`}
          />
        ) : (
          <MessagePanel
            title="Thanks. We've already got your documents"
            body="This link has already been used. If you think something is missing, tell us and we will take another look."
          />
        )}

        {/* ⚠️ ALWAYS PRESENT, NEVER GATED ON A SUCCESSFUL UPLOAD. A subbie with
            no CIS statements to hand still has to reach the bank step, and this
            is what makes "I submitted and there was no way onward" (James, 14
            Sep 2026) unreachable rather than merely fixed — not merely because
            this button renders unconditionally, but because `bank_documents`
            is now ALWAYS servable, whatever the subbie's position
            (`redirectTargetForStep`, lib/journey/step-guard.ts, fixed 15 Sep
            2026): its input is the subbie's own files, exactly like this
            station's own input, so pressing this button can never bounce back
            to the page it was pressed from. Before that fix, a subbie with
            nothing sent yet stood at the `cis_documents` position, and this
            same button pointed at a station the guard read as "too early" and
            redirected straight back here.

            Withheld only on an expired link, where the next page would refuse
            them too.

            A plain anchor through Base UI's `render` prop, never a <Link>:
            /upload paths are credentials and only a document navigation drops a
            resident fbevents.js. */}
        {status !== "expired" && (
          <div className="mt-10 text-center">
            <Button
              className="w-full sm:w-auto"
              render={<a href={`/upload/${encodeURIComponent(token)}/bank`} />}
            >
              Next: send your bank statements
            </Button>
          </div>
        )}

        {/*
          REMOVED (28 Aug 2026): the footnote sign-in line that used to sit here.
          It offered to "follow your claim without this link" via a /signup link
          — friction (typing an address we already hold) and, once a successful
          CIS upload renders NextStepsPanel above with its own one-tap sign-in
          button, a second, competing prompt on the same page. Two routes onward
          is worse than one; NextStepsPanel is now the only door.
        */}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>
    </>
  );
}
