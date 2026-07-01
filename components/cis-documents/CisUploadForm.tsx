"use client";

/**
 * CIS document upload form (client island).
 *
 * Mirrors components/contact/ContactForm.tsx: react-hook-form + zod for the text fields,
 * shadcn Form primitives, a fetch POST to /api/cis-documents/submit, and a friendly
 * success panel. Files are held in local state (react-hook-form doesn't bind file
 * inputs cleanly) and assembled into a multipart FormData on submit — the browser sets
 * the Content-Type/boundary, so we never set it manually.
 *
 * Only the opaque `token` is passed in from the server page — no PII, nothing in the URL.
 * The client guards are a courtesy; the server (route + store + DB) re-validates and is
 * authoritative.
 */

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import { NINO_RE, UTR_RE, normaliseNino, validateStatementFiles } from "@/lib/cis-documents/validation";

// Same rules the server enforces (lib/cis-documents/validation.ts), kept friendly for a
// non-technical tradesperson.
const uploadSchema = z.object({
  utr: z
    .string()
    .trim()
    .regex(UTR_RE, { message: "Your UTR should be 10 digits." }),
  ni: z
    .string()
    .trim()
    .refine((v) => NINO_RE.test(normaliseNino(v)), {
      message: "That National Insurance number doesn't look right (e.g. QQ123456C).",
    }),
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your documents.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function CisUploadForm({ token }: { token: string }) {
  const form = useForm<UploadValues>({
    resolver: zodResolver(uploadSchema),
    defaultValues: { utr: "", ni: "", consent: false },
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
      ),
    );
  }

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    const filesProblem = validateStatementFiles(
      files.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    );
    if (filesProblem) {
      setFileError(filesProblem);
      return;
    }

    const body = new FormData();
    body.set("token", token);
    body.set("utr", values.utr);
    body.set("ni", values.ni);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch("/api/cis-documents/submit", { method: "POST", body });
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

  if (sent) {
    return (
      <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold">
          ✓
        </span>
        <h2 className="mt-4 text-xl font-bold">Got it — thank you</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Your documents are with us securely. We&apos;ll check your CIS refund and a real
          person will be in touch.
        </p>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
      >
        <div className="grid gap-4">
          <FormField
            control={form.control}
            name="utr"
            render={({ field }) => (
              <FormItem>
                <FormLabel>UTR (Unique Taxpayer Reference)</FormLabel>
                <FormControl>
                  <Input
                    placeholder="10 digits"
                    inputMode="numeric"
                    autoComplete="off"
                    className="h-11"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="ni"
            render={({ field }) => (
              <FormItem>
                <FormLabel>National Insurance number</FormLabel>
                <FormControl>
                  <Input
                    placeholder="QQ 12 34 56 C"
                    autoComplete="off"
                    autoCapitalize="characters"
                    className="h-11"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormItem>
            <FormLabel>
              CIS statements{" "}
              <span className="text-muted-foreground font-normal">
                (PDF or photo — up to {MAX_STATEMENT_FILES} files, {MAX_STATEMENT_FILE_MB}MB each)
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
                {files.length} file{files.length === 1 ? "" : "s"} ready to send.
              </p>
            )}
            {fileError && (
              <p className="text-destructive mt-1 text-sm font-medium">{fileError}</p>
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
                  I agree to Quibo securely storing these documents to check my CIS refund.
                </FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

        {serverError && (
          <p className="text-destructive mt-3 text-sm font-medium">{serverError}</p>
        )}

        <Button
          type="submit"
          disabled={form.formState.isSubmitting || !consentGiven}
          className="mt-5 h-auto w-full rounded-full px-6 py-3.5 text-base font-bold"
        >
          {form.formState.isSubmitting ? "Sending…" : "Send my documents"}
        </Button>
      </form>
    </Form>
  );
}
