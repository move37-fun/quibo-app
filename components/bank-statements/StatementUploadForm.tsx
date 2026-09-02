"use client";

/**
 * Bank-statement upload form (client island), rendered in TWO places: as a step in the
 * calculator right after lead capture, and on the tokenised upload page for a subbie who
 * never ran the calculator. Mirrors components/cis-documents/CisUploadForm.tsx:
 * react-hook-form + zod for the text fields, shadcn Form primitives, files held in local
 * state and assembled into a multipart FormData on submit (the browser sets the
 * boundary), and a friendly success panel.
 *
 * The flow is repeatable — one account/batch at a time — so the success panel offers
 * "Add another account" (reset for a fresh batch). Uploading is optional in both hosts.
 *
 * OWNERSHIP IS A DISCRIMINATED PROP, not two optional ids. Each host proves the upload
 * belongs to its lead a different way — a calculator session, or a server-minted upload
 * token — and they post to different endpoints as a result. Modelling it as a union
 * means a call site cannot supply half of one proof, or accidentally supply neither; the
 * endpoint is derived from the same value rather than passed alongside it, so the two
 * cannot disagree. No PII goes in either shape, and no lead id at all in the token one.
 *
 * The client guards are a courtesy; the server (route + store + DB) re-validates and is
 * authoritative — including the ownership proof, which is never checked here.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, FileText, X } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { FieldContent, FieldError } from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_BANK_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
} from "@/config/uploads";
import { formatFileSize, validateStatementFiles } from "@/lib/uploads/files";

// Account label and period are optional (a subbie may not know exact dates); consent is
// required. The server re-validates and is authoritative.
const uploadSchema = z.object({
  accountLabel: z.string().trim().max(120).optional(),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your statements.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

/**
 * How this upload proves it belongs to its lead. See the module doc — the endpoint is
 * derived from this, so the proof and the door it opens can never drift apart.
 */
export type StatementUploadOwnership =
  /** In-calculator: the browser holds the lead id and its capture session. */
  | { kind: "session"; leadId: string; sessionId: string }
  /** Tokenised link: the server resolves the lead; the client is never told it. */
  | { kind: "token"; token: string }
  /**
   * Signed-in customer, on their own dashboard. The lead id is NOT the proof here —
   * the session is; the route re-checks this id against findAdoptableCases before
   * storing anything, so a forged one 404s.
   *
   * Sending it at all is safe for the same reason the session door's is: /dashboard
   * only ever renders an id this session already resolved for itself.
   */
  | { kind: "case"; leadId: string };

/**
 * What is attached but NOT yet sent.
 *
 * Presented like CaseDocuments' "What you've sent us" on purpose — the two sit
 * inches apart on the dashboard and describe the same kind of thing, so a
 * different treatment would read as a different kind of object. The distinction
 * is tense, and the heading carries it: this list is what you are ABOUT to send,
 * and every row can still be taken back out.
 *
 * Before this existed the form said only "3 files ready to send", so a subbie who
 * attached the wrong month, or the same month twice, had no way to notice before
 * submitting — and no way to fix it short of reloading the page.
 */
function SelectedFiles({
  files,
  onRemove,
  onClear,
}: {
  files: File[];
  onRemove: (index: number) => void;
  onClear: () => void;
}) {
  if (files.length === 0) return null;

  return (
    <div className="mt-3 rounded-lg border bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="font-semibold text-sm">
          Ready to send{" "}
          <span className="text-muted-foreground font-normal">
            ({files.length} of {MAX_BANK_STATEMENT_FILES})
          </span>
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClear}
          className="h-auto px-2 py-1 text-xs"
        >
          Remove all
        </Button>
      </div>
      <ul className="flex flex-col gap-1">
        {files.map((file, index) => (
          // Keyed on the same triple the dedupe uses, which guarantees it is
          // unique — so no array index is needed. Two same-named files from
          // different accounts differ in size or timestamp and both survive.
          <li
            key={`${file.name}:${file.size}:${file.lastModified}`}
            className="flex items-center gap-2"
          >
            <FileText
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
            <span className="text-muted-foreground shrink-0 text-xs">
              {formatFileSize(file.size)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onRemove(index)}
              aria-label={`Remove ${file.name}`}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StatementUploadForm({
  ownership,
  onDone,
  onSkip,
}: {
  ownership: StatementUploadOwnership;
  /** Continue to the next step. Omitted where the upload IS the last step. */
  onDone?: () => void;
  /** Skip path. Omitted where the host offers no next step to skip to. */
  onSkip?: () => void;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: {
      accountLabel: "",
      periodStart: "",
      periodEnd: "",
      consent: false,
    },
  });
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const consentGiven = form.watch("consent");

  const atFileLimit = files.length >= MAX_BANK_STATEMENT_FILES;

  /** Re-run the shared validator over a candidate list and store both. */
  function applyFiles(next: File[]) {
    setFiles(next);
    setFileError(
      next.length === 0
        ? null
        : validateStatementFiles(
            next.map((f) => ({ name: f.name, size: f.size, type: f.type })),
            MAX_BANK_STATEMENT_FILES,
          ),
    );
  }

  /**
   * ADDS to the selection rather than replacing it.
   *
   * A full tax year is twelve statements, and a file picker is a poor way to select
   * twelve things at once — people pick a few, then a few more. Replacing meant the
   * second pick silently discarded the first, and it also made "remove one file"
   * meaningless: you could not get back to eleven without redoing all of them.
   *
   * Deduped on name+size+lastModified so picking the same file twice is a no-op
   * instead of uploading it twice. Not on name alone: two different accounts
   * genuinely produce "statement.pdf", and dropping the second would lose a real
   * document silently.
   */
  function onFilesChange(list: FileList | null) {
    const picked = list ? Array.from(list) : [];
    if (picked.length === 0) return;

    const seen = new Set(
      files.map((f) => `${f.name}:${f.size}:${f.lastModified}`),
    );
    const added = picked.filter(
      (f) => !seen.has(`${f.name}:${f.size}:${f.lastModified}`),
    );
    applyFiles([...files, ...added]);
  }

  function removeFile(index: number) {
    applyFiles(files.filter((_, i) => i !== index));
  }

  function clearFiles() {
    applyFiles([]);
  }

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    const filesProblem = validateStatementFiles(
      files.map((f) => ({ name: f.name, size: f.size, type: f.type })),
      MAX_BANK_STATEMENT_FILES,
    );
    if (filesProblem) {
      setFileError(filesProblem);
      return;
    }

    // The proof and the endpoint come from the SAME value, so a session payload can
    // never be posted at the token door or vice versa.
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
    if (values.accountLabel) body.set("accountLabel", values.accountLabel);
    if (values.periodStart) body.set("periodStart", values.periodStart);
    if (values.periodEnd) body.set("periodEnd", values.periodEnd);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch(endpoint, {
        method: "POST",
        body,
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    if (!result.ok) {
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }
    setSent(true);
  }

  /** Reset for a fresh batch (a second account) after a successful upload. */
  function addAnother() {
    form.reset({
      accountLabel: "",
      periodStart: "",
      periodEnd: "",
      consent: false,
    });
    setFiles([]);
    setFileError(null);
    setServerError(null);
    setSent(false);
  }

  if (sent) {
    return (
      <div className="p-2 text-center">
        {/* Decorative brandmark — aria-hidden, since "Statements received" follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Got statements from another bank
          account? Add them now
          {onDone ? " — otherwise there's one last step to finish." : "."}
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
          {/* Only where the host HAS a next step — on the tokenised page the upload
              is the whole errand, so a "Continue" button would lead nowhere. */}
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

        <h2 className="text-2xl font-bold">Send us your bank statements</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Upload one account at a time (PDF or photo). We store these securely
          to work out your refund — you can skip and do this later.
        </p>

        <div className="mt-4 grid gap-4">
          <FormField
            control={form.control}
            name="accountLabel"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Which account?{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="e.g. Barclays current account"
                    autoComplete="off"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="grid grid-cols-2 gap-3">
            <FormField
              control={form.control}
              name="periodStart"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Period from{" "}
                    <span className="text-muted-foreground font-normal">
                      (optional)
                    </span>
                  </FormLabel>
                  <FormControl>
                    <DatePicker
                      value={field.value}
                      onChange={field.onChange}
                      aria-label="Period from"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="periodEnd"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    to{" "}
                    <span className="text-muted-foreground font-normal">
                      (optional)
                    </span>
                  </FormLabel>
                  <FormControl>
                    <DatePicker
                      value={field.value}
                      onChange={field.onChange}
                      aria-label="Period to"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormItem>
            <FormLabel>
              Statements{" "}
              <span className="text-muted-foreground font-normal">
                (PDF or photo — up to {MAX_BANK_STATEMENT_FILES} files,{" "}
                {MAX_STATEMENT_FILE_MB}MB each)
              </span>
            </FormLabel>
            <p
              id="statement-upload-hint"
              className="text-muted-foreground -mt-1 text-xs leading-relaxed"
            >
              Send all {MAX_BANK_STATEMENT_FILES} monthly statements for the
              year in one go, for this account. You can add them in batches —
              they build up in the list below. Then set{" "}
              <strong className="font-semibold">Period from</strong> to the
              start date on your{" "}
              <strong className="font-semibold">first</strong> statement, and{" "}
              <strong className="font-semibold">to</strong> the end date on your{" "}
              <strong className="font-semibold">last</strong> one, so the dates
              cover the whole set.
            </p>
            <FormControl>
              <Input
                type="file"
                multiple
                accept={ACCEPT}
                // `py-0 file:align-middle`, NOT the `pt-2.5` this replaces. The stock
                // Input is `h-8` with `py-1`, leaving a 22px content box — but the
                // file-selector button is `file:h-6` (24px), so it never fitted, and
                // `pt-2.5` pushed it down another 10px on top of that. The old value
                // was compensating for a taller input that no longer exists (the
                // component went to shadcn's stock sizes). Dropping the vertical
                // padding gives the button the full 30px box, and `align-middle`
                // centres it there instead of sitting it on the text baseline.
                //
                // Applied HERE and not in components/ui/input.tsx on purpose: that file
                // is deliberately stock, and a text input must keep its `py-1`.
                className="cursor-pointer py-0 file:align-middle"
                disabled={atFileLimit}
                aria-describedby="statement-upload-hint"
                onChange={(e) => {
                  onFilesChange(e.target.files);
                  // Clear the native value so the SAME file can be picked again
                  // after being removed. Without this the input still holds it,
                  // the change event never fires, and re-adding looks broken.
                  e.target.value = "";
                }}
              />
            </FormControl>
            {atFileLimit && (
              <p className="text-muted-foreground mt-1 text-xs">
                That&apos;s the maximum of {MAX_BANK_STATEMENT_FILES}. Remove
                one to swap it for another.
              </p>
            )}
            {fileError && (
              <FieldError className="mt-1 font-medium">{fileError}</FieldError>
            )}

            <SelectedFiles
              files={files}
              onRemove={removeFile}
              onClear={clearFiles}
            />
          </FormItem>
        </div>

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
