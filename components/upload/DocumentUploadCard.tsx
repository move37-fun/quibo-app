"use client";

import { X } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { DocumentFamilyGroup } from "@/components/upload/DocumentFamilyGroup";
import { DocumentUploadZone } from "@/components/upload/DocumentUploadZone";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_ACCOUNTS_PER_SUBMISSION,
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
  STATEMENT_PERIOD_LABEL,
} from "@/config/uploads";
import {
  addFiles,
  EMPTY_SELECTION,
  type FileSelection,
  isAtLimit,
  removeFile,
} from "@/lib/uploads/selection";

export type DocumentFamily = "bank" | "cis" | "credit_card";

export interface UploadDocument {
  readonly file: File;
  readonly family: DocumentFamily;
  /**
   * Which account slot within the family this file belongs to, 0-based.
   *
   * ⛔ NOT COSMETIC, AND NOT A LABEL. `reconcileBankBatch` sorts a batch by period and
   * requires each statement's CLOSING balance to equal the next one's OPENING balance.
   * Two different accounts in one batch have unrelated balances, so they cannot chain:
   * the batch fails reconciliation and never reaches categorisation. Posting one batch
   * per account is what makes a second account work at all.
   *
   * ⚠️ CIS CARRIES NO ACCOUNT and always sits at 0, deliberately. CIS statements are
   * per CONTRACTOR, not per account, and their gate checks the two identities printed
   * on each statement's face with no batch chain at all, so splitting them would buy
   * nothing and cost a send.
   */
  readonly account: number;
}

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

const MAX_FILES: Record<DocumentFamily, number> = {
  bank: MAX_BANK_STATEMENT_FILES,
  cis: MAX_STATEMENT_FILES,
  credit_card: MAX_CARD_STATEMENT_FILES,
};

const LABELS: Record<DocumentFamily, string> = {
  bank: "Bank statements",
  cis: "CIS statements",
  credit_card: "Credit card statements",
};

const DESCRIPTIONS: Record<DocumentFamily, string> = {
  bank: "These show the day-to-day costs paid from your work accounts.",
  cis: "These show what each contractor paid you and deducted for tax.",
  credit_card: "Add these if you use a credit card for work spending.",
};

const PROMPTS: Record<DocumentFamily, string> = {
  bank: "Add your bank statements",
  cis: "Add your CIS statements",
  credit_card: "Add your credit card statements",
};

function selectionFor(
  documents: readonly UploadDocument[],
  family: DocumentFamily,
  account: number,
  error: string | null,
): FileSelection {
  return {
    files: documents
      .filter((item) => item.family === family && item.account === account)
      .map((item) => item.file),
    error,
  };
}

/**
 * The label stored against a batch, and the heading shown above its zone.
 *
 * ⚠️ DISPLAY ONLY DOWNSTREAM: nothing derives a figure from `account_label` (the admin
 * batch table and the dashboard's document grouping are its only readers). What makes
 * the accounts real is that each is its OWN BATCH, not that it carries a name.
 */
function accountLabel(family: DocumentFamily, account: number): string {
  const base = family === "credit_card" ? "Credit card" : "Bank account";
  return `${base} ${account + 1}`;
}

/**
 * ⛔ THERE IS NO "I HAVE NO CIS STATEMENTS" CONTROL, AND ITS REMOVAL IS THE
 * POINT (Gabriel, staging, 21 Sep 2026). It used to sit under the CIS zone and
 * swap that zone for a "CIS statements skipped" panel, and because it also
 * recorded `cis_skipped_at` the panel came back on every later visit — so a
 * subbie who pressed it once, then found a statement, had no way back to the
 * drop zone. All three zones are now simply optional, exactly as the
 * credit-card zone always was: declining is pressing send without adding
 * anything, which needs no record and strands nobody.
 *
 * Nothing downstream lost a gate with it. Since the five-station rail (#586)
 * `hasArtifact("documents")` is `statementBatchCount > 0` — bank statements
 * only — so no skip marker was ever needed to advance past this station.
 */
export function DocumentUploadCard({
  token: _token,
  ownership,
  reviewHref: _reviewHref,
  bankStatementsReceived,
  cisStatementsReceived = false,
  onSubmitted,
}: {
  token?: string;
  /** Signed-in case proof; the upload routes verify it against the session. */
  ownership?: { kind: "session"; leadId: string };
  reviewHref?: string;
  bankStatementsReceived: boolean;
  cisStatementsReceived?: boolean;
  onSubmitted?: () => void;
}) {
  const [documents, setDocuments] = useState<UploadDocument[]>([]);
  /**
   * How many account slots each statement family shows. One each to start: a second
   * appears only when the subbie asks for it, so the common single-account case is
   * unchanged.
   *
   * ⚠️ CIS IS ABSENT BY TYPE, not defaulted to 1. CIS statements are per contractor
   * and reconcile individually with no batch chain, so an account slot would be a
   * meaningless division and a second needless send.
   */
  const [accounts, setAccounts] = useState<{
    bank: number;
    credit_card: number;
  }>({ bank: 1, credit_card: 1 });
  const [consent, setConsent] = useState(false);
  const [sentStatementCounts, setSentStatementCounts] = useState<{
    bank: number[];
    credit_card: number[];
  } | null>(null);
  /**
   * Whether a statement batch has landed from THIS card at any point, as opposed
   * to the batch whose counts are currently on screen.
   *
   * Separate from `sentStatementCounts` only because "send more" clears those
   * counts to reopen the zones. Folding the two would re-close the send button
   * behind `bankReady` straight after a successful send, telling a subbie who
   * had just handed over twelve bank statements that they still had to add one.
   */
  const [statementBatchSent, setStatementBatchSent] = useState(false);
  /**
   * Files accepted by the CIS door, or null while none have been.
   *
   * ⛔ ITS OWN MARKER, NEVER FOLDED INTO `sentStatementCounts`. The two doors are
   * separate endpoints and a send can succeed at one and fail at the other, so a
   * single marker would either re-post an already-stored batch on the retry or
   * refuse to retry the half that failed. Per-door markers are what make
   * "pressing send again retries only what did not land" true here.
   */
  const [sentCisCount, setSentCisCount] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<DocumentFamily, string | null>>({
    bank: null,
    cis: null,
    credit_card: null,
  });
  const consentId = useId();

  const filesFor = (family: DocumentFamily, account: number) =>
    documents
      .filter((item) => item.family === family && item.account === account)
      .map((item) => item.file);

  /** Anything selected for this family, across every one of its accounts. */
  const hasFiles = (family: DocumentFamily) =>
    documents.some((item) => item.family === family);

  /** How many account slots this family currently shows. CIS is always exactly one. */
  const accountCount = (family: DocumentFamily) =>
    family === "cis" ? 1 : accounts[family];

  function addAccount(family: "bank" | "credit_card") {
    setAccounts((current) => ({
      ...current,
      [family]: Math.min(current[family] + 1, MAX_ACCOUNTS_PER_SUBMISSION),
    }));
  }

  function removeAccount(family: "bank" | "credit_card", account: number) {
    // Keep later slots and their files together when an added account is removed.
    setDocuments((current) =>
      current.flatMap((item) => {
        if (item.family !== family) return [item];
        if (item.account === account) return [];
        return [
          item.account > account
            ? { ...item, account: item.account - 1 }
            : item,
        ];
      }),
    );
    setAccounts((current) => ({ ...current, [family]: current[family] - 1 }));
  }

  function storeSelection(
    family: DocumentFamily,
    account: number,
    selection: FileSelection,
  ) {
    // Replaces this ACCOUNT's files only. Filtering on family alone would wipe a
    // sibling account's selection every time this one changed.
    setDocuments((current) => [
      ...current.filter(
        (item) => item.family !== family || item.account !== account,
      ),
      ...selection.files.map((file) => ({ file, family, account })),
    ]);
    setErrors((current) => ({ ...current, [family]: selection.error }));
  }

  function add(
    family: DocumentFamily,
    account: number,
    files: FileList | null,
  ) {
    const current = selectionFor(documents, family, account, errors[family]);
    storeSelection(
      family,
      account,
      addFiles(current, files, MAX_FILES[family]),
    );
  }

  function remove(family: DocumentFamily, account: number, index: number) {
    const current = selectionFor(documents, family, account, errors[family]);
    storeSelection(
      family,
      account,
      removeFile(current, index, MAX_FILES[family]),
    );
  }

  function clear(family: DocumentFamily, account: number) {
    storeSelection(family, account, EMPTY_SELECTION);
  }

  async function post(body: FormData, endpoint: string, fallback: string) {
    try {
      const response = await fetch(endpoint, { method: "POST", body });
      const result = (await response.json()) as {
        ok?: boolean;
        error?: string;
      };
      return response.ok && result.ok
        ? ({ ok: true } as const)
        : ({ ok: false, error: result.error ?? fallback } as const);
    } catch {
      return { ok: false, error: fallback } as const;
    }
  }

  /**
   * The upload boundary deliberately accepts one list. The three visible lanes only
   * tag files; partitioning into today's two storage doors happens here, at the last
   * possible moment. A future classifier can replace those tags without replacing the
   * form's state or submit contract.
   */
  async function submitDocuments(allDocuments: readonly UploadDocument[]) {
    if (Object.values(errors).some((error) => error !== null)) return;

    setSending(true);
    setServerError(null);

    const bank = allDocuments.filter((item) => item.family === "bank");
    const card = allDocuments.filter((item) => item.family === "credit_card");
    const cis = allDocuments.filter((item) => item.family === "cis");

    if (!sentStatementCounts && bank.length + card.length > 0) {
      /**
       * ⛔ ONE REQUEST PER ACCOUNT, AND THAT IS THE WHOLE POINT OF THE ACCOUNT SLOTS.
       * `reconcileBankBatch` sorts a batch by period and requires each statement's
       * closing balance to equal the next one's opening balance. Two accounts in one
       * batch have unrelated balances, so the chain cannot join: the batch fails
       * reconciliation and never reaches categorisation. Before the slots existed
       * this card posted everything as one batch, so a subbie with two accounts was
       * silently unreconcilable.
       *
       * Bank and card accounts are posted SEPARATELY rather than paired by index: a
       * subbie may have two bank accounts and one card, and pairing them by position
       * would invent a relationship between unrelated documents.
       */
      const batches: { files: File[]; field: string; label: string }[] = [];
      for (let account = 0; account < accounts.bank; account++) {
        const files = bank
          .filter((item) => item.account === account)
          .map((item) => item.file);
        if (files.length > 0) {
          batches.push({
            files,
            field: "files",
            label: accountLabel("bank", account),
          });
        }
      }
      for (let account = 0; account < accounts.credit_card; account++) {
        const files = card
          .filter((item) => item.account === account)
          .map((item) => item.file);
        if (files.length > 0) {
          batches.push({
            files,
            field: "cardFiles",
            label: accountLabel("credit_card", account),
          });
        }
      }

      for (const batch of batches) {
        const body = new FormData();
        if (ownership) body.set("leadId", ownership.leadId);
        else if (_token) body.set("token", _token);
        body.set("consent", consent ? "true" : "false");
        body.set("accountLabel", batch.label);
        for (const file of batch.files) body.append(batch.field, file);

        const result = await post(
          body,
          ownership
            ? "/api/dashboard/bank-statements/submit"
            : "/api/bank-statements/submit-by-token",
          "We couldn't send your bank statements. Please try again.",
        );
        if (!result.ok) {
          // ⚠️ Stops at the first failure rather than pressing on, and the counts
          // below are NOT set, so pressing send again retries the whole statement
          // half. That can re-post an account that already landed. Accepted as the
          // lesser fault: the alternative is a subbie whose second account silently
          // never arrives, and a duplicate batch is visible to an operator where a
          // missing one is not.
          setServerError(result.error);
          setSending(false);
          return;
        }
      }

      setSentStatementCounts({
        bank: Array.from(
          { length: accounts.bank },
          (_, account) =>
            bank.filter((item) => item.account === account).length,
        ),
        credit_card: Array.from(
          { length: accounts.credit_card },
          (_, account) =>
            card.filter((item) => item.account === account).length,
        ),
      });
      setStatementBatchSent(true);
    }

    if (sentCisCount === null && cis.length > 0) {
      const body = new FormData();
      if (ownership) body.set("leadId", ownership.leadId);
      else if (_token) body.set("token", _token);
      body.set("consent", consent ? "true" : "false");
      for (const item of cis) body.append("files", item.file);

      const result = await post(
        body,
        ownership
          ? "/api/dashboard/cis-documents/submit"
          : "/api/cis-documents/statements-by-token",
        "We couldn't send your CIS statements. Please try again.",
      );
      if (!result.ok) {
        setServerError(result.error);
        setSending(false);
        return;
      }
      setSentCisCount(cis.length);
    }

    setSending(false);
    onSubmitted?.();
    if (_reviewHref) window.location.assign(_reviewHref);
  }

  /**
   * Reopen all three zones for a further batch, keeping what has already been
   * stored exactly where it is.
   *
   * ⚠️ THIS IS WHAT REPLACES `StatementUploadForm`'s "Add another account" ON THE
   * PAGE THAT NO LONGER RENDERS THAT FORM. Without it the only way to send a
   * second bank account from this card is to reload the page, which is an
   * affordance nothing on screen tells anyone about — and the sent panels below
   * otherwise read as a terminal state for a step that is explicitly repeatable.
   *
   * Consent is re-asked rather than carried over: it is given per batch, which is
   * the same posture the form this replaces takes on its own reset.
   */
  function sendMore() {
    setDocuments([]);
    setSentStatementCounts(null);
    setSentCisCount(null);
    setServerError(null);
    setConsent(false);
    setErrors({ bank: null, cis: null, credit_card: null });
  }

  /**
   * Every account slot for one statement family, plus the control that adds another.
   *
   * ⚠️ THE BUTTON IS HIDDEN ONCE ANYTHING HAS BEEN SENT, not merely disabled: past a
   * send the zones are replaced by their "sent" panels, so an extra slot would add a
   * zone nobody can fill and a label for a batch that will never exist.
   */
  function family(name: "bank" | "credit_card", optional: boolean) {
    const sent =
      (name === "bank"
        ? sentStatementCounts?.bank
        : sentStatementCounts?.credit_card) !== undefined;
    const slots = Array.from({ length: accounts[name] }, (_, i) => i);
    const label = name === "credit_card" ? "credit card" : "bank account";

    return (
      <>
        {slots.map((account) => (
          <div key={`${name}-${account}`}>
            {zone(
              name,
              optional,
              account,
              account > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${label} ${account + 1}`}
                  onClick={() => removeAccount(name, account)}
                >
                  <X aria-hidden className="size-4" />
                </Button>
              ) : undefined,
            )}
          </div>
        ))}
        {!sent && accounts[name] < MAX_ACCOUNTS_PER_SUBMISSION && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => addAccount(name)}
          >
            Add another {label}
          </Button>
        )}
      </>
    );
  }

  function zone(
    family: DocumentFamily,
    optional: boolean,
    account = 0,
    legendAction?: ReactNode,
  ) {
    const files = filesFor(family, account);
    // Only name the account once there is more than one of it: "Bank statements"
    // reads better than "Bank statements (Bank account 1)" for the subbie who has
    // one, which is most of them.
    const label =
      accountCount(family) > 1
        ? `${LABELS[family]} (${accountLabel(family, account)})`
        : LABELS[family];
    // A door that has accepted a batch shows what it took instead of a zone, so
    // the files cannot be posted twice by a second press of the send button. CIS
    // is included since 22 Sep 2026: while this card always navigated away on
    // success its zone could not be pressed again, but the production page it now
    // renders on is terminal, so leaving CIS files selected there would have sent
    // the same statements a second time and paid to parse them twice.
    const sentCount =
      family === "cis"
        ? sentCisCount
        : (sentStatementCounts?.[family][account] ?? null);
    if (sentCount !== null) {
      return (
        <section className="border-border border-t pt-5" role="status">
          <p className="font-semibold">
            {sentCount > 0
              ? `${label} sent`
              : `No ${label.toLowerCase()} added`}
          </p>
          {sentCount > 0 && (
            <p className="text-muted-foreground mt-1 text-sm">
              {sentCount} file{sentCount === 1 ? "" : "s"} received securely.
            </p>
          )}
        </section>
      );
    }
    return (
      <DocumentUploadZone
        label={label}
        description={DESCRIPTIONS[family]}
        prompt={PROMPTS[family]}
        optional={optional}
        files={files}
        error={errors[family]}
        maxFiles={MAX_FILES[family]}
        disabled={isAtLimit(
          selectionFor(documents, family, account, errors[family]),
          MAX_FILES[family],
        )}
        accept={ACCEPT}
        showDivider={family !== "bank" || account !== 1}
        legendAction={legendAction}
        onFiles={(picked) => add(family, account, picked)}
        onRemove={(index) => remove(family, account, index)}
        onClear={() => clear(family, account)}
      />
    );
  }

  // `statementBatchSent` rather than `sentStatementCounts !== null`, so that
  // "send more" reopening the zones does not also re-impose the bank requirement
  // on someone who has already sent their bank statements from this very card.
  const bankReady =
    bankStatementsReceived || statementBatchSent || hasFiles("bank");

  /**
   * CIS statements are REQUIRED since 22 Sep 2026 (Gabriel).
   *
   * ⚠️ THIS IS A REVERSAL, AND A DEFENSIBLE ONE. All three families were made
   * optional on 21 Sep when the skip control went, on the grounds that declining is
   * pressing send with nothing in the zone. But the CIS deduction IS the refund: a
   * claim with no CIS statement has nothing to reclaim, so letting it through spends
   * a parse and an operator's time on a case that cannot produce a figure.
   *
   * ⛔ IT MUST NOT STRAND THE SUBBIE WHOSE CONTRACTOR HAS NOT SENT THEIRS. The gate
   * is on THIS SEND, not on the case: the link stays live for its full TTL, the other
   * zones keep whatever was put in them, and coming back later with the statement
   * works. Nothing is recorded that would make the refusal permanent, which is
   * exactly the trap the deleted `cis_skipped_at` control fell into.
   */
  const cisReady =
    cisStatementsReceived || sentCisCount !== null || hasFiles("cis");

  // Every zone has been replaced by a sent panel, so there is nothing left for
  // the send button to post and "send more" is the only action that does
  // anything. ONE PRIMARY ACTION AT A TIME, never both: while any zone is still
  // open, the send button already covers adding to it, and a second control
  // beside it saying "send more" would be two ways to do the same thing.
  const everyZoneSent = sentStatementCounts !== null && sentCisCount !== null;

  return (
    <fieldset
      aria-label="Document upload"
      className="border-border bg-card rounded-2xl border p-5 sm:p-6"
    >
      <div className="space-y-5">
        {/* Bank first because it is the only required family, then the two
            optional ones. The CIS zone has no state that can replace it: see
            the note on this component for why the skip control went. */}
        <DocumentFamilyGroup
          title="Bank statements"
          count={
            documents.filter((document) => document.family === "bank").length ||
            undefined
          }
        >
          {family("bank", false)}
        </DocumentFamilyGroup>
        {/* CIS is no longer optional (Gabriel, 22 Sep 2026): the CIS deduction IS
            the refund, so a claim with no CIS statement has nothing to reclaim. */}
        <DocumentFamilyGroup
          title="CIS statements"
          count={
            documents.filter((document) => document.family === "cis").length ||
            undefined
          }
        >
          {zone("cis", false)}
        </DocumentFamilyGroup>
        <DocumentFamilyGroup
          title="Credit card statements"
          count={
            documents.filter((document) => document.family === "credit_card")
              .length || undefined
          }
        >
          {family("credit_card", true)}
        </DocumentFamilyGroup>
      </div>

      <div className="mt-5 flex items-start gap-3 text-sm">
        <Checkbox
          id={consentId}
          checked={consent}
          onCheckedChange={(checked) => setConsent(checked === true)}
        />
        <label
          htmlFor={consentId}
          className="text-muted-foreground leading-snug"
        >
          I agree to Quibo securely storing these statements to check my refund.
        </label>
      </div>

      <p className="text-muted-foreground mt-3 text-xs">
        {/* Restated here as well as in the page hero above, deliberately: the
            card's "Send more statements" control reopens all three zones after
            a send, and by then the subbie has scrolled well past the hero. The
            tax-year window is the one rule that decides whether a document is
            any use to us, so it is worth saying twice. */}
        PDF only, up to {MAX_STATEMENT_FILE_MB}MB per file. Your documents must
        cover {STATEMENT_PERIOD_LABEL}.
      </p>

      {serverError && (
        <p className="text-destructive mt-3 text-sm font-medium" role="alert">
          {serverError}
        </p>
      )}

      {everyZoneSent ? (
        <Button
          type="button"
          variant="outline"
          className="mt-5 w-full"
          onClick={sendMore}
        >
          Send more statements
        </Button>
      ) : (
        <Button
          type="button"
          className="mt-5 w-full"
          disabled={sending || !consent || !bankReady || !cisReady}
          onClick={() => void submitDocuments(documents)}
        >
          {sending ? (
            <>
              <Spinner />
              Sending…
            </>
          ) : (
            "That's everything I've got"
          )}
        </Button>
      )}

      {/* ⛔ A DISABLED BUTTON MUST SAY WHY. Without this the CIS requirement is an
          unexplained dead control, which is the mirror of this repo's other copy
          trap (telling someone to do something the screen gives no way to do).
          Named narrowly: it fires only for the CIS gate, so it never blames the
          missing thing when the real blocker is consent or bank statements. */}
      {!everyZoneSent && consent && bankReady && !cisReady && (
        <p className="text-muted-foreground mt-3 text-sm" role="status">
          Add at least one CIS statement to send. They show the tax already
          taken off your pay, which is what we are claiming back. If your
          contractor has not sent them yet, come back to this link when they do.
        </p>
      )}
    </fieldset>
  );
}
