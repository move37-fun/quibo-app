"use client";

/**
 * Bank-statement upload form (client island), shown as a step in the calculator right
 * after lead capture. Mirrors components/cis-documents/CisUploadForm.tsx: react-hook-form
 * + zod for the text fields, shadcn Form primitives, files held in local state and
 * assembled into a multipart FormData on submit (the browser sets the boundary), and a
 * friendly success panel.
 *
 * The flow is repeatable — one account/batch at a time — so the success panel offers
 * "Add another account" (reset for a fresh batch) alongside "Done". Uploading is optional;
 * the parent also renders a skip path.
 *
 * Only the leadId + session id are passed in (no PII in the URL). The client guards are a
 * courtesy; the server (route + store + DB) re-validates and is authoritative.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_BANK_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
} from "@/config/uploads";
import { validateStatementFiles } from "@/lib/uploads/files";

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

export function StatementUploadForm({
  leadId,
  sessionId,
  onDone,
  onSkip,
}: {
  leadId: string;
  sessionId: string;
  onDone: () => void;
  onSkip: () => void;
}) {
  const form = useForm<UploadValues>({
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

  function onFilesChange(list: FileList | null) {
    const picked = list ? Array.from(list) : [];
    setFiles(picked);
    setFileError(
      validateStatementFiles(
        picked.map((f) => ({ name: f.name, size: f.size, type: f.type })),
        MAX_BANK_STATEMENT_FILES,
      ),
    );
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

    const body = new FormData();
    body.set("leadId", leadId);
    body.set("sessionId", sessionId);
    if (values.accountLabel) body.set("accountLabel", values.accountLabel);
    if (values.periodStart) body.set("periodStart", values.periodStart);
    if (values.periodEnd) body.set("periodEnd", values.periodEnd);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch("/api/bank-statements/submit", {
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
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold">
          ✓
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Got statements from another bank
          account? Add them now — otherwise there&apos;s one last step to
          finish.
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={addAnother}
            className="h-auto rounded-full px-6 py-3 text-base font-bold"
          >
            Add another account
          </Button>
          <Button
            type="button"
            onClick={onDone}
            className="h-auto rounded-full px-6 py-3 text-base font-bold"
          >
            Continue →
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="p-1">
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
                    className="h-11"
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
            <FormControl>
              <Input
                type="file"
                multiple
                accept={ACCEPT}
                className="h-11 cursor-pointer pt-2.5"
                onChange={(e) => onFilesChange(e.target.files)}
              />
            </FormControl>
            {files.length > 0 && !fileError && (
              <p className="text-muted-foreground mt-1 text-xs">
                {files.length} file{files.length === 1 ? "" : "s"} ready to
                send.
              </p>
            )}
            {fileError && (
              <p className="text-destructive mt-1 text-sm font-medium">
                {fileError}
              </p>
            )}
          </FormItem>
        </div>

        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem className="mt-5">
              <div className="flex items-start gap-3">
                <FormControl>
                  <Checkbox
                    className="mt-0.5"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                </FormControl>
                <FormLabel className="text-muted-foreground text-sm font-normal leading-snug">
                  I agree to Quibo securely storing these statements to check my
                  refund.
                </FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

        {serverError && (
          <p className="text-destructive mt-3 text-sm font-medium">
            {serverError}
          </p>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <Button
            type="submit"
            disabled={form.formState.isSubmitting || !consentGiven}
            className="h-auto w-full rounded-full px-6 py-3.5 text-base font-bold"
          >
            {form.formState.isSubmitting ? "Sending…" : "Send my statements"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onSkip}
            className="h-auto w-full rounded-full px-6 py-2 text-sm font-semibold"
          >
            I&apos;ll do this later
          </Button>
        </div>
      </form>
    </Form>
  );
}
