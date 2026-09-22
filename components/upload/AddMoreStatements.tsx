"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

/**
 * "Add more" for ONE document family, in a popover under that family's own list.
 *
 * *"Remove the send us your statements section at the bottom, and put a small
 * button under each collapsible instead."* (Gabriel, staging, 16 Sep 2026.) The
 * review page used to end in the whole of `StatementUploadForm`, which asked a
 * subbie who had already sent everything to fill in accounts and periods again
 * to add one late statement.
 *
 * ⛔ THIS IS NOT A NEW DOOR, FOR ANY OF THE THREE FAMILIES. It posts to the same
 * routes the document step already posts to — `/api/bank-statements/submit-by-token`
 * for bank and card files, `/api/cis-documents/statements-by-token` for CIS ones
 * (added 21 Sep 2026) — with the same ownership proof (the token, in the BODY,
 * never a header) and the same consent wording. No new validation path exists for
 * these files, and the server still re-checks everything. Both routes are
 * repeatable and neither claims the token, which is what makes "add one more"
 * safe to offer at all.
 *
 * ⚠️ IT IS ONLY CORRECT ON TOP OF THE BATCH MERGE (16 Sep 2026). Each send
 * creates a NEW batch; while `loadCaseProposals` read the newest batch alone,
 * pressing this would have superseded everything already reviewed, so "add one
 * more statement" would have silently discarded the other twelve.
 *
 * ⚠️ AND IT MAKES THE OPEN OVER-CLAIM RISK ROUTINE RATHER THAN UNUSUAL. Merging
 * batches means a period sent twice is counted twice unless the line-level
 * dedupe catches it, and that dedupe keys on the narrative, so a re-issued
 * export of the SAME month in different wording gets through. This control is an
 * invitation to send more documents, which is exactly the path that leads there.
 * The reasoning, and what a real fix would take, is on `dedupeCandidateLines`.
 *
 * WHY NOT `StatementUploadForm` ITSELF, shrunk. That component owns multi-account
 * state, per-account periods, and a partial-send recovery model for when three of
 * four accounts posted. None of that belongs in a popover holding one drop zone,
 * and importing it would drag all three in.
 */

/**
 * The three families this control can add to.
 *
 * ⛔ DELIBERATELY NOT `StatementSourceType`, WHICH THIS USED TO BE. That type is
 * the `parsed_statements.source_type` domain vocabulary — bank and credit card,
 * the two families that share a table, a parse pipeline and a batch. CIS
 * statements are none of those: a different table, a different route, a
 * different pipeline. Widening the domain type to carry a presentation family
 * would let a CIS file be handed to something expecting a parsed bank or card
 * statement, so the union stops here, at the component that needs all three.
 */
export type AddMoreFamily = "bank" | "credit_card" | "cis";

/**
 * Where each family's batch goes, and under which field name.
 *
 * ⛔ THE ZONE A FILE LANDS IN IS ITS SOURCE TYPE, and the server builds its
 * `sourceType` key by key from these field names. A card statement posted as
 * `files` would be stored as a bank statement, and a card's identity is INVERTED
 * against a bank's: its purchases would be recorded as INCOME and the bill
 * payment as the expense, and the arithmetic would still reconcile.
 *
 * ⚠️ CIS IS THE ONE THAT CHANGES THE ENDPOINT, NOT JUST THE FIELD. It uses
 * `files` exactly as the bank family does, so keying only on the field name
 * would post CIS statements to the bank route and store them as bank
 * statements — reconciling against the wrong identity entirely. Endpoint and
 * field are one record for that reason: neither can be set without the other.
 * Both routes take the token in the BODY and are repeatable; neither claims it.
 */
const DESTINATION: Record<AddMoreFamily, { endpoint: string; field: string }> =
  {
    bank: { endpoint: "/api/bank-statements/submit-by-token", field: "files" },
    credit_card: {
      endpoint: "/api/bank-statements/submit-by-token",
      field: "cardFiles",
    },
    cis: { endpoint: "/api/cis-documents/statements-by-token", field: "files" },
  };

/**
 * Per-family caps, matching each route's own. They are genuinely separate
 * constants (see config/uploads.ts) and must not collapse into one here.
 */
const MAX_FILES: Record<AddMoreFamily, number> = {
  bank: MAX_BANK_STATEMENT_FILES,
  credit_card: MAX_CARD_STATEMENT_FILES,
  cis: MAX_STATEMENT_FILES,
};

/**
 * ⚠️ DERIVED, NEVER TYPED OUT — this one was, and it drifted. Until 22 Sep 2026 this
 * popover hardcoded `"application/pdf,image/jpeg,image/png"` while every other
 * uploader in the app joined `ALLOWED_STATEMENT_MIME`, so narrowing intake to PDF
 * would have left this single door still offering photos in its picker dialog.
 */
const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

/** What each zone collects. Required by FileDropzone, never defaulted. */
const PROMPT: Record<AddMoreFamily, string> = {
  bank: "Add more bank statements",
  credit_card: "Add more credit card statements",
  cis: "Add more CIS statements",
};

/**
 * Disambiguates the three triggers for a screen reader listing the page's
 * buttons: all read "Add more" visually, and the section heading above them is
 * not part of any button's accessible name.
 */
const TRIGGER_LABEL: Record<AddMoreFamily, string> = {
  bank: "Add more bank statements",
  credit_card: "Add more credit card statements",
  cis: "Add more CIS statements",
};

export function AddMoreStatements({
  token,
  family,
  onSent,
  triggerText = "Add more",
}: {
  /** The ownership proof. Goes in the body; never a header, never a lead id. */
  token: string;
  family: AddMoreFamily;
  /**
   * Called once the batch is stored. The review list restarts its poll here, so
   * the new files appear as "waiting to be read" and animate exactly like the
   * originals: no second progress mechanism.
   */
  onSent: () => void;
  /** Review failures use the concrete preferred action from the parsing spec. */
  triggerText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const selected = useSelectedFiles(MAX_FILES[family]);
  const consentId = useId();

  async function send() {
    // Truthy means a problem: the hook stores and returns the message. This is
    // the one place an EMPTY selection is an error.
    if (selected.validate()) return;

    setSending(true);
    setServerError(null);

    const body = new FormData();
    body.set("token", token);
    // Server-stamped `consent_at`; this only records that the tick happened. The
    // Send button is disabled until it does, so "false" is unreachable here, and
    // sending the literal keeps the field's meaning explicit at the wire.
    body.set("consent", "true");
    // No `accountLabel` and no period. Both are optional on the route, and this
    // popover deliberately asks for neither: one late statement is not an account
    // to describe, and the form that does ask is one step back. The consequence
    // is recorded on `dedupeCandidateLines` (these batches carry NULL period
    // columns), and it is not the blocker it first looks like: a reconciled
    // statement carries its own machine-read period, which is a better basis for
    // any future overlap check than a customer-typed one that was always optional.
    // Endpoint and field read from ONE record, in one statement, so a family can
    // never be posted to the wrong route under the right field name.
    const { endpoint, field } = DESTINATION[family];
    for (const file of selected.files) body.append(field, file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header: the browser sets the multipart boundary itself.
      const res = await fetch(endpoint, {
        method: "POST",
        body,
      });
      result = (await res.json()) as { ok: boolean; error?: string };
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    setSending(false);

    if (!result.ok) {
      // The popover STAYS OPEN on failure, holding the selection: closing it
      // would take away both the error and the files the subbie just chose.
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }

    selected.clear();
    setConsent(false);
    setOpen(false);
    onSent();
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={TRIGGER_LABEL[family]}
          />
        }
      >
        {triggerText}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-4">
        <FileDropzone
          onFiles={selected.add}
          prompt={PROMPT[family]}
          disabled={selected.atLimit}
          accept={ACCEPT}
          multiple
        />

        {selected.error && (
          <FieldError className="mt-2">{selected.error}</FieldError>
        )}

        <SelectedFiles
          files={selected.files}
          maxFiles={MAX_FILES[family]}
          onRemove={selected.remove}
          onClear={selected.clear}
        />

        {/* Verbatim from StatementUploadForm: this is the disclosure the whole
            upload path relies on, so the two must not drift into saying
            different things about the same storage. */}
        <div className="mt-4 flex items-start gap-2">
          <Checkbox
            id={consentId}
            checked={consent}
            onCheckedChange={(v) => setConsent(v === true)}
          />
          <Label
            htmlFor={consentId}
            className="text-muted-foreground items-start font-normal leading-snug"
          >
            I agree to Quibo securely storing these statements to check my
            refund.
          </Label>
        </div>

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <Button
          type="button"
          onClick={send}
          disabled={sending || !consent}
          className="mt-4 w-full"
        >
          {sending ? (
            <>
              <Spinner />
              Sending…
            </>
          ) : (
            "Send"
          )}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
