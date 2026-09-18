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

export function DocumentUploadCard({
  token: _token,
  reviewHref: _reviewHref,
  cisSkipped: initialCisSkipped,
  cisDocumentsReceived: _cisDocumentsReceived,
  bankStatementsReceived,
}: {
  token: string;
  reviewHref?: string;
  cisSkipped: boolean;
  cisDocumentsReceived: boolean;
  bankStatementsReceived: boolean;
}) {
  const [documents, setDocuments] = useState<UploadDocument[]>([]);
  const [consent, setConsent] = useState(false);
  const [cisSkipped, setCisSkipped] = useState(
    initialCisSkipped && !_cisDocumentsReceived,
  );
  const [sentStatementCounts, setSentStatementCounts] = useState<{
    bank: number;
    credit_card: number;
  } | null>(null);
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

  function skipCis() {
    clear("cis");
    setCisSkipped(true);
    void fetch("/api/upload/cis-skip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: _token }),
    }).catch(() => {
      // The choice still applies to this visit. A network failure means the server
      // may ask again next time, but optional CIS must not trap the current journey.
    });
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
    }

    if (cis.length > 0) {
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
    }

    setSending(false);
    if (_reviewHref) window.location.assign(_reviewHref);
  }

  function zone(family: DocumentFamily, optional: boolean) {
    const files = filesFor(family);
    const label = LABELS[family];
    if (sentStatementCounts && family !== "cis") {
      const sentCount = sentStatementCounts[family];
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
        footer={
          family === "cis" && !_cisDocumentsReceived ? (
            <Button
              type="button"
              variant="ghost"
              className="mt-3 w-full"
              onClick={skipCis}
            >
              I have no CIS statements
            </Button>
          ) : undefined
        }
      />
    );
  }

  const bankReady =
    bankStatementsReceived ||
    sentStatementCounts !== null ||
    filesFor("bank").length > 0;

  return (
    <fieldset
      aria-label="Document upload"
      className="border-border bg-card rounded-2xl border p-5 sm:p-6"
    >
      <div className="space-y-5">
        {zone("bank", false)}
        {cisSkipped ? (
          <section
            className="border-border border-t pt-5"
            aria-label="CIS statements"
            role="status"
          >
            <p className="font-semibold">CIS statements skipped</p>
            <p className="text-muted-foreground mt-1 text-sm">
              We won&apos;t hold up your statement review.
            </p>
          </section>
        ) : (
          zone("cis", true)
        )}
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
        PDF or photo, up to {MAX_STATEMENT_FILE_MB}MB per file.
      </p>

      {serverError && (
        <p className="text-destructive mt-3 text-sm font-medium" role="alert">
          {serverError}
        </p>
      )}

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
    </fieldset>
  );
}
