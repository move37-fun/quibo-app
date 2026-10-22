"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import type { UploadReceipt } from "@/lib/uploads/duplicate-types";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

/**
 * One inline uploader, shared by Documents and AI Review. An account's files
 * remain visible above it. Each send creates a separate processing batch.
 * Failed submissions retain files and consent; a new account's UUID survives
 * retries so those retries never allocate another account number.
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
  ownership,
  family,
  accountLabel,
  accountId,
  newAccount = false,
  defaultOpen = false,
  inline = false,
  onSent,
  triggerText = "Add more documents",
}: {
  /** The ownership proof. Goes in the body; never a header, never a lead id. */
  token?: string;
  ownership?: CaseOwnership;
  family: AddMoreFamily;
  /** Keep later batches grouped under the account whose control was used. */
  accountLabel?: string;
  accountId?: string;
  newAccount?: boolean;
  defaultOpen?: boolean;
  /** Show the picker directly inside its family instead of a second disclosure. */
  inline?: boolean;
  /**
   * Called once the batch is stored. The review list restarts its poll here, so
   * the new files appear as "waiting to be read" and animate exactly like the
   * originals: no second progress mechanism.
   */
  onSent: () => void;
  /** Review failures use the concrete preferred action from the parsing spec. */
  triggerText?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<
    (UploadReceipt & { duplicateKeys: string[] }) | null
  >(null);
  const selected = useSelectedFiles(MAX_FILES[family]);
  const consentId = useId();
  const newAccountId = useRef<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  async function send() {
    // Truthy means a problem: the hook stores and returns the message. This is
    // the one place an EMPTY selection is an error.
    if (sending || !consent || selected.validate()) return;

    setSending(true);
    setReceipt(null);
    setServerError(null);

    const body = new FormData();
    const proof = ownership ?? { kind: "token" as const, token: token ?? "" };
    if (proof.kind === "token") body.set("token", proof.token);
    else body.set("leadId", proof.leadId);
    // Server-stamped `consent_at`; this only records that the tick happened. The
    // Send button is disabled until it does, so "false" is unreachable here, and
    // sending the literal keeps the field's meaning explicit at the wire.
    body.set("consent", "true");
    // Preserve account identity from the group whose control was used. Periods
    // remain omitted: a reconciled statement carries its own machine-read period.
    if (accountId) body.set("accountId", accountId);
    else if (newAccount && family !== "cis") {
      newAccountId.current ??= crypto.randomUUID();
      body.set("newAccountId", newAccountId.current);
    } else if (accountLabel) body.set("accountLabel", accountLabel);
    // Endpoint and field read from ONE record, in one statement, so a family can
    // never be posted to the wrong route under the right field name.
    const { endpoint: tokenEndpoint, field } = DESTINATION[family];
    const endpoint =
      proof.kind === "token"
        ? tokenEndpoint
        : family === "cis"
          ? "/api/dashboard/cis-documents/submit"
          : "/api/dashboard/bank-statements/submit";
    for (const file of selected.files) body.append(field, file);

    let result: { ok: boolean; error?: string } & UploadReceipt;
    try {
      // No Content-Type header: the browser sets the multipart boundary itself.
      const res = await fetch(endpoint, {
        method: "POST",
        body,
      });
      result = (await res.json()) as {
        ok: boolean;
        error?: string;
      } & UploadReceipt;
      if (!res.ok) result.ok = false;
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    setSending(false);

    if (!result.ok) {
      // The uploader stays open on failure, holding the selection: closing it
      // would take away both the error and the files the subbie just chose.
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }

    setReceipt({
      ...result,
      duplicateKeys: (result.duplicates ?? []).map(() => crypto.randomUUID()),
    });
    selected.clear();
    setConsent(false);
    newAccountId.current = null;
    close();
    onSent();
  }

  return (
    <Collapsible
      open={inline || open}
      onOpenChange={(value) => {
        if (!sending) setOpen(value);
      }}
    >
      {!inline && (
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="sm"
              ref={triggerRef}
              disabled={sending}
              aria-label={
                accountLabel
                  ? `${triggerText} for ${accountLabel}`
                  : newAccount
                    ? triggerText
                    : TRIGGER_LABEL[family]
              }
            />
          }
        >
          {triggerText}
        </CollapsibleTrigger>
      )}
      <CollapsibleContent className="mt-4">
        <fieldset disabled={sending} aria-busy={sending} className="min-w-0">
          <legend className="sr-only">{accountLabel ?? triggerText}</legend>
          {/* Keep the format rule beside the picker on every account and document family. */}
          <p className="text-muted-foreground mb-2 text-sm">PDF files only.</p>
          <FileDropzone
            onFiles={selected.add}
            prompt={
              newAccount
                ? family === "bank"
                  ? "Upload bank statements"
                  : "Upload credit card statements"
                : PROMPT[family]
            }
            disabled={sending || selected.atLimit}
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

          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              type="button"
              onClick={send}
              disabled={sending || !consent}
              className="w-full sm:w-auto"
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
            {!inline && (
              <Button
                type="button"
                variant="outline"
                disabled={sending}
                onClick={close}
              >
                Cancel
              </Button>
            )}
          </div>
        </fieldset>
      </CollapsibleContent>
      {!!receipt?.duplicates?.length && (
        <div
          role="status"
          className="bg-muted/40 mt-3 rounded-lg border border-border p-3 text-sm"
        >
          <p className="font-medium">
            {receipt.acceptedCount
              ? `${receipt.acceptedCount} new ${receipt.acceptedCount === 1 ? "file uploaded" : "files uploaded"}. Duplicate files were skipped.`
              : "These files are already included. No extra copies were uploaded."}
          </p>
          <ul className="mt-2 space-y-2 text-muted-foreground">
            {receipt.duplicates.map((file, index) => (
              <li key={receipt.duplicateKeys[index]} className="break-words">
                <span className="font-medium text-foreground">{file.name}</span>
                {file.receivedAt ? (
                  <>
                    : already uploaded
                    {file.accountLabel ? ` to ${file.accountLabel}` : ""} on{" "}
                    {new Intl.DateTimeFormat("en-GB", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(file.receivedAt))}
                    .
                  </>
                ) : (
                  ": already included in this upload."
                )}
                {file.originalName !== file.name && (
                  <> Saved as {file.originalName}.</>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Collapsible>
  );
}
