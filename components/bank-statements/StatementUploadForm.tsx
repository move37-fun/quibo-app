"use client";

/**
 * Bank/credit-card statement upload form (client island), rendered in THREE places: as
 * page 5 of the calculator right after lead capture, on the tokenised upload page for a
 * subbie who never ran the calculator, and on the signed-in customer's own dashboard.
 * Mirrors components/cis-documents/CisUploadForm.tsx: react-hook-form + zod for the
 * consent tick, shadcn Form primitives, files held in local state and assembled into a
 * multipart FormData on submit (the browser sets the boundary), and a friendly success
 * panel.
 *
 * SEVERAL ACCOUNTS STACK ON THIS PAGE (Rich, 2026-09-11: "when you add an account it
 * goes onto the next page asking for another one, can we just have a add button here
 * instead?"). Before this, sending an account replaced the form with the success panel,
 * whose "Add another account" button reset it for a fresh batch: a subbie with a current
 * account and a savings account went through that round trip once per account.
 *
 * ⚠️ ONE ACCOUNT IS STILL ONE BATCH AND ONE POST. The wire did not change, and must not.
 * A batch carries a SINGLE accountLabel and period, so it could never describe two
 * accounts; and MAX_STATEMENT_TOTAL_MB (90MB) exists to keep ONE request under
 * Cloudflare's ~100MB body cap, so merging accounts into a single request would put
 * every account against one ceiling sized for one. The accounts therefore go up
 * SEQUENTIALLY, one request each, which is also why three 90MB multiparts never race.
 *
 * ⚠️ A PARTIAL SEND IS A REAL STATE, AND `AccountDraft.status` IS WHAT MAKES IT
 * RECOVERABLE. If the second of three accounts fails, the first is already stored and
 * already in the parse pipeline. Pressing Send again retries only what did not land:
 * re-posting a sent account would create a DUPLICATE batch and a second paid parse run
 * over the same statements, and nothing downstream would flag the duplicate as wrong.
 *
 * TWO DROP ZONES PER ACCOUNT, not one with per-file tagging (Rich, 2026-09-04: "Next
 * page bank statements, and c[redit] card if they use also/instead"). The zone a file
 * lands in on the client IS its source type (StatementSourceType): one decision per
 * account rather than N. A card statement is accepted with NO bank statement at all:
 * neither zone is individually required at submit, only that each account overall is not
 * empty. The card zone (CardStatementZone) renders on the SESSION and TOKEN doors, whose
 * routes both read a `cardFiles` field; the signed-in DASHBOARD door stays bank-only
 * because its route does not (see the module doc on lib/bank-statements/store.ts).
 *
 * ⚠️ THE TOKEN DOOR GAINED IT ON 10 Sep 2026, and not as an enhancement. The journey now
 * redirects every captured subbie to /upload/<token> after capture, which retires the
 * session door for the web path, so leaving the card zone there alone would have left
 * credit-card statements with NO door anywhere in the product.
 *
 * OWNERSHIP IS A DISCRIMINATED PROP, not two optional ids. Each host proves the upload
 * belongs to its lead a different way: a calculator session, a server-minted upload
 * token, or a signed-in customer's own case, and they post to different endpoints as a
 * result. Modelling it as a union means a call site cannot supply half of one proof, or
 * accidentally supply neither; the endpoint (and whether the card zone renders) is
 * derived from the same value rather than passed alongside it, so they cannot disagree.
 * No PII goes in either of the first two shapes, and no lead id at all in the token one.
 *
 * The client guards are a courtesy; the server (route + store + DB) re-validates and is
 * authoritative, including the ownership proof, which is never checked here.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  AccountBlock,
  type AccountDraft,
  emptyAccount,
} from "@/components/bank-statements/AccountBlock";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldContent, FieldError } from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Spinner } from "@/components/ui/spinner";
import {
  MAX_ACCOUNTS_PER_SUBMISSION,
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  STATEMENT_PERIOD_RANGE,
} from "@/config/uploads";
import { validateForSubmit } from "@/lib/uploads/selection";

// Consent is the only thing react-hook-form owns now: the account fields live in the
// accounts array, because their files have to live there (a hook cannot be called once
// per array element) and splitting one account across two state systems would let its
// text and its files disagree about which account they belong to.
const uploadSchema = z.object({
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your statements.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

/**
 * How this upload proves it belongs to its lead. See the module doc: the endpoint is
 * derived from this, so the proof and the door it opens can never drift apart.
 */
export type StatementUploadOwnership =
  /** In-calculator: the browser holds the lead id and its capture session. */
  | { kind: "session"; leadId: string; sessionId: string }
  /** Tokenised link: the server resolves the lead; the client is never told it. */
  | { kind: "token"; token: string }
  /**
   * Signed-in customer, on their own dashboard. The lead id is NOT the proof here:
   * the session is, and the route re-checks this id against findAdoptableCases before
   * storing anything, so a forged one 404s.
   *
   * Sending it at all is safe for the same reason the session door's is: /dashboard
   * only ever renders an id this session already resolved for itself.
   */
  | { kind: "case"; leadId: string };

/** The outcome of one account's request. */
type SendResult = { ok: boolean; error?: string };

/**
 * Post ONE account as one batch.
 *
 * Module-level and ownership-taking rather than a closure, so the switch below stays the
 * single place that pairs a proof with a door.
 */
async function postAccount(
  account: AccountDraft,
  ownership: StatementUploadOwnership,
  consent: boolean,
): Promise<SendResult> {
  const body = new FormData();
  let endpoint: string;
  // One switch decides BOTH the proof and the door, so a payload for one can never
  // be posted at another's. Exhaustive on purpose: a fourth ownership kind added
  // without its endpoint is a compile error, not a silently misrouted upload.
  switch (ownership.kind) {
    case "session":
      body.set("leadId", ownership.leadId);
      body.set("sessionId", ownership.sessionId);
      endpoint = "/api/bank-statements/submit";
      break;
    case "token":
      body.set("token", ownership.token);
      endpoint = "/api/bank-statements/submit-by-token";
      break;
    case "case":
      // No secret rides along: the session cookie is the proof, and the route
      // re-checks this id against findAdoptableCases before storing anything.
      body.set("leadId", ownership.leadId);
      endpoint = "/api/dashboard/bank-statements/submit";
      break;
  }
  if (account.label) body.set("accountLabel", account.label);
  if (account.periodStart) body.set("periodStart", account.periodStart);
  if (account.periodEnd) body.set("periodEnd", account.periodEnd);
  body.set("consent", consent ? "true" : "false");
  // The zone a file was dropped in IS its source type: bank files ride "files"
  // (unchanged field name, so the token/dashboard routes need no change), card
  // files ride a second "cardFiles" field the session route alone reads today.
  for (const file of account.bank.files) body.append("files", file);
  for (const file of account.card.files) body.append("cardFiles", file);

  try {
    // No Content-Type header: the browser sets the multipart boundary itself.
    const res = await fetch(endpoint, { method: "POST", body });
    return (await res.json()) as SendResult;
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

/**
 * Check one account, returning it with whatever is wrong recorded on it.
 *
 * Rich, 2026-09-04 ("also/instead"): a card statement is accepted with NO bank statement
 * at all, so neither zone alone is required, only that the account as a whole isn't
 * empty. `validateForSubmit` treats an EMPTY selection as an error, which would wrongly
 * block a card-only or bank-only account, so only a zone that actually has files is
 * asked to check itself; "attach at least one" is answered once, for the account.
 */
function checkedAccount(account: AccountDraft): AccountDraft {
  const bankHasFiles = account.bank.files.length > 0;
  const cardHasFiles = account.card.files.length > 0;

  if (!bankHasFiles && !cardHasFiles) {
    return { ...account, problem: "Please attach at least one statement." };
  }
  return {
    ...account,
    problem: null,
    bank: bankHasFiles
      ? validateForSubmit(account.bank, MAX_BANK_STATEMENT_FILES)
      : account.bank,
    card: cardHasFiles
      ? validateForSubmit(account.card, MAX_CARD_STATEMENT_FILES)
      : account.card,
  };
}

/** Anything that should stop the whole send. */
const accountIsBlocked = (account: AccountDraft): boolean =>
  account.status !== "sent" &&
  (account.problem !== null ||
    account.bank.error !== null ||
    account.card.error !== null);

export function StatementUploadForm({
  ownership,
  onDone,
  onSkip,
  nextHref,
  nextLabel = "Next: see what we found",
}: {
  ownership: StatementUploadOwnership;
  /** Continue to the next step. Omitted where the upload IS the last step. */
  onDone?: () => void;
  /** Skip path. Omitted where the host offers no next step to skip to. */
  onSkip?: () => void;
  /**
   * The review step, as a STRING href, never a callback: the token pages that mount
   * this form are Server Components, and any function prop crossing that boundary
   * throws at render as the masked React error #441 (see `CisStatementUploadForm`'s
   * `doneHref` for the same reason — NOT `CisUploadForm`, which is the separate,
   * identity-bearing form and has no such prop).
   *
   * ⛔ IT IS NOT `doneHref` UNDER ANOTHER NAME, AND UNIFYING THE TWO WOULD UNDO A
   * FIX AT EACH END. `CisStatementUploadForm.doneHref` NAVIGATES on success and
   * renders no acknowledgement, because that acknowledgement screen was itself the
   * reported defect: advancing IS the confirmation there. This prop KEEPS the sent
   * panel and renders a link inside it, because "Add another account" is a real and
   * common next action on this form, so the send-more path must survive having
   * somewhere else to go. Same shape, opposite behaviour, both deliberate.
   *
   * ⚠️ AND IT IS NOT `ParseProgressList`'s `nextHref` EITHER, which is three-state
   * (a string, omitted, or `null` for terminal) and gated on categorisation being
   * done; nor `CisSkipButton`'s, which is where a subbie lands AFTER recording a
   * skip. This one is a plain optional href, ungated: it renders once, on a panel
   * that only exists after a successful send.
   */
  nextHref?: string;
  /** Copy for the explicit completion action on the consolidated upload page. */
  nextLabel?: string;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: { consent: false },
  });

  // A counter rather than an index: an id has to survive an account being removed from
  // the MIDDLE of the list, or React would reuse one account's DOM (and its half-typed
  // label) for the next account along.
  const nextId = useRef(0);
  const mintId = () => {
    nextId.current += 1;
    return `account-${nextId.current}`;
  };
  const [accounts, setAccounts] = useState<AccountDraft[]>(() => [
    emptyAccount("account-0"),
  ]);

  // Wherever the ENDPOINT can store card files. ⚠️ Not simply "not case": the
  // dashboard route still does not read `cardFiles`, so rendering the zone there
  // would silently drop every file dropped into it.
  const showCardZone =
    ownership.kind === "session" || ownership.kind === "token";
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const consentGiven = form.watch("consent");

  const replaceAccount = (next: AccountDraft) =>
    setAccounts((current) => current.map((a) => (a.id === next.id ? next : a)));

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    // Check everything BEFORE sending anything. Sending the accounts that are ready and
    // quietly skipping one that is empty would leave a subbie believing they had sent an
    // account they had not.
    const checked = accounts.map((a) =>
      a.status === "sent" ? a : checkedAccount(a),
    );
    setAccounts(checked);
    if (checked.some(accountIsBlocked)) return;

    // One request per account, in order. `settled` is threaded through the loop rather
    // than read back from state because setState is not synchronous: reading `accounts`
    // here would see the value from before the first account was marked sent.
    let settled = checked;
    for (const account of checked) {
      if (account.status === "sent") continue;
      const result = await postAccount(account, ownership, values.consent);
      settled = settled.map((a) =>
        a.id !== account.id
          ? a
          : result.ok
            ? { ...a, status: "sent" as const, failure: null }
            : {
                ...a,
                failure:
                  result.error ?? "Something went wrong. Please try again.",
              },
      );
      setAccounts(settled);
    }

    if (settled.every((a) => a.status === "sent")) {
      setSent(true);
    } else if (settled.length > 1) {
      // Only worth saying when there are several: with one account the message against
      // that account has already said it, and repeating it reads as two failures.
      setServerError(
        "Some accounts didn't send. The ones marked above need another go.",
      );
    }
  }

  /** Reset for a fresh round of accounts after every account has landed. */
  function addAnother() {
    form.reset({ consent: false });
    nextId.current = 0;
    setAccounts([emptyAccount("account-0")]);
    setServerError(null);
    setSent(false);
  }

  if (sent) {
    return (
      <div className="p-2 text-center">
        {/* Decorative brandmark: aria-hidden, since "Statements received" follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Got statements from another bank
          account? Add them now
          {/* ⛔ COUNTS NOTHING. This used to read "otherwise there's one last
              step to finish", which was true only of a journey that ended at
              this page. On the stepped journey /review is followed by
              /questions and then /return, so the sentence became false the
              moment this branch first rendered anywhere real (its other
              trigger, `onDone`, has no production call site). Say that there is
              more to do, never how much: the number changes with the journey
              and nothing here can see it. */}
          {onDone || nextHref ? ", otherwise carry on when you're ready." : "."}
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={addAnother}
            className="w-auto"
          >
            Add another account
          </Button>
          {/* THE WAY ONWARD, and the fix for a dead end rather than a convenience.
              Without it the only control here was "Add another account", so a
              subbie who had finished could reach the review step only by
              reloading — which correctly re-serves THIS page, so its heading
              then disagreed with the rail (Gabriel, staging, 16 Sep 2026,
              reported as a wrong page title).

              A plain anchor through Base UI's `render` prop, never a <Link>:
              /upload paths are credentials. */}
          {nextHref && (
            <Button
              type="button"
              className="w-auto"
              render={<a href={nextHref} />}
            >
              {nextLabel}
            </Button>
          )}
          {/* Only where the host HAS a next step as a callback: on the tokenised
              page the upload is the whole errand, so a "Continue" button would
              lead nowhere. */}
          {onDone && (
            <Button type="button" onClick={onDone} className="w-auto">
              Continue →
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="p-1">
        <FormErrorSummary className="mb-4" />

        {/* States the tax year rather than asking the subbie to type dates (Rich,
            2026-09-04), matching the wording on the CIS step. Derived from
            SA103S_TAX_YEAR_START/END since 22 Sep 2026: this sentence was one of
            three hand-written copies of the form year, which is how a screen goes on
            naming last year's window after config moves. */}
        <h2 className="text-2xl font-bold">
          Send us your statements: {STATEMENT_PERIOD_RANGE}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Send whichever accounts hold most of your work expenses. You don’t
          need to send them all. We store these securely to work out your
          refund. You can skip and do this later.
        </p>

        <div className="mt-4">
          {accounts.map((account, index) => (
            <AccountBlock
              key={account.id}
              account={account}
              position={index + 1}
              total={accounts.length}
              showCardZone={showCardZone}
              onChange={replaceAccount}
              // No removal when there is only one: there would be nothing left to send.
              onRemove={
                accounts.length > 1
                  ? () =>
                      setAccounts((current) =>
                        current.filter((a) => a.id !== account.id),
                      )
                  : undefined
              }
            />
          ))}
        </div>

        {/* The button Rich asked for, on the form rather than a page after it. It stops
            at MAX_ACCOUNTS_PER_SUBMISSION because one account is one batch and the parse
            pipeline caps batches per lead per day: see that constant. */}
        {accounts.length < MAX_ACCOUNTS_PER_SUBMISSION && (
          <Button
            type="button"
            variant="outline"
            className="mt-2 w-full"
            onClick={() =>
              setAccounts((current) => [...current, emptyAccount(mintId())])
            }
          >
            <Plus aria-hidden className="size-4" />
            Add another account
          </Button>
        )}

        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-5">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  I agree to Quibo securely storing these statements to check my
                  refund.
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <Button
            type="submit"
            disabled={form.formState.isSubmitting || !consentGiven}
            className="w-full"
          >
            {form.formState.isSubmitting ? (
              <>
                <Spinner />
                Sending…
              </>
            ) : (
              "Send my statements"
            )}
          </Button>
          {/* Same reasoning as Continue: nothing to skip TO on the tokenised page. */}
          {onSkip && (
            <Button
              type="button"
              variant="subtle-link"
              className="w-full"
              onClick={onSkip}
            >
              I&apos;ll do this later
            </Button>
          )}
        </div>
      </form>
    </Form>
  );
}
