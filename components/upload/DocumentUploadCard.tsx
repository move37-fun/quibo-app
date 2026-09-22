"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { DocumentUploadZone } from "@/components/upload/DocumentUploadZone";
import {
  ALLOWED_STATEMENT_MIME,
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
  error: string | null,
): FileSelection {
  return {
    files: documents
      .filter((item) => item.family === family)
      .map((item) => item.file),
    error,
  };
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
  reviewHref: _reviewHref,
  bankStatementsReceived,
}: {
  token: string;
  reviewHref?: string;
  bankStatementsReceived: boolean;
}) {
  const [documents, setDocuments] = useState<UploadDocument[]>([]);
  const [consent, setConsent] = useState(false);
  const [sentStatementCounts, setSentStatementCounts] = useState<{
    bank: number;
    credit_card: number;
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

  const filesFor = (family: DocumentFamily) =>
    documents.filter((item) => item.family === family).map((item) => item.file);

  function storeSelection(family: DocumentFamily, selection: FileSelection) {
    setDocuments((current) => [
      ...current.filter((item) => item.family !== family),
      ...selection.files.map((file) => ({ file, family })),
    ]);
    setErrors((current) => ({ ...current, [family]: selection.error }));
  }

  function add(family: DocumentFamily, files: FileList | null) {
    const current = selectionFor(documents, family, errors[family]);
    storeSelection(family, addFiles(current, files, MAX_FILES[family]));
  }

  function remove(family: DocumentFamily, index: number) {
    const current = selectionFor(documents, family, errors[family]);
    storeSelection(family, removeFile(current, index, MAX_FILES[family]));
  }

  function clear(family: DocumentFamily) {
    storeSelection(family, EMPTY_SELECTION);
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
      const body = new FormData();
      body.set("token", _token);
      body.set("consent", consent ? "true" : "false");
      for (const item of bank) body.append("files", item.file);
      for (const item of card) body.append("cardFiles", item.file);

      const result = await post(
        body,
        "/api/bank-statements/submit-by-token",
        "We couldn't send your bank statements. Please try again.",
      );
      if (!result.ok) {
        setServerError(result.error);
        setSending(false);
        return;
      }
      setSentStatementCounts({
        bank: bank.length,
        credit_card: card.length,
      });
      setStatementBatchSent(true);
    }

    if (sentCisCount === null && cis.length > 0) {
      const body = new FormData();
      body.set("token", _token);
      body.set("consent", consent ? "true" : "false");
      for (const item of cis) body.append("files", item.file);

      const result = await post(
        body,
        "/api/cis-documents/statements-by-token",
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

  function zone(family: DocumentFamily, optional: boolean) {
    const files = filesFor(family);
    const label = LABELS[family];
    // A door that has accepted a batch shows what it took instead of a zone, so
    // the files cannot be posted twice by a second press of the send button. CIS
    // is included since 22 Sep 2026: while this card always navigated away on
    // success its zone could not be pressed again, but the production page it now
    // renders on is terminal, so leaving CIS files selected there would have sent
    // the same statements a second time and paid to parse them twice.
    const sentCount =
      family === "cis" ? sentCisCount : (sentStatementCounts?.[family] ?? null);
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
          selectionFor(documents, family, errors[family]),
          MAX_FILES[family],
        )}
        accept={ACCEPT}
        onFiles={(picked) => add(family, picked)}
        onRemove={(index) => remove(family, index)}
        onClear={() => clear(family)}
      />
    );
  }

  // `statementBatchSent` rather than `sentStatementCounts !== null`, so that
  // "send more" reopening the zones does not also re-impose the bank requirement
  // on someone who has already sent their bank statements from this very card.
  const bankReady =
    bankStatementsReceived || statementBatchSent || filesFor("bank").length > 0;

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
        {zone("bank", false)}
        {zone("cis", true)}
        {zone("credit_card", true)}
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
          disabled={sending || !consent || !bankReady}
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
    </fieldset>
  );
}
