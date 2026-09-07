"use client";

/**
 * CIS statement upload (client island) — the calculator's step after lead capture,
 * Rich's page 4: "they need load CIS statements for April 25 to April 26".
 *
 * FILES ONLY. Mirrors components/bank-statements/StatementUploadForm.tsx but is
 * deliberately the simpler thing: no account label, no period pickers (the year is
 * fixed and stated), and — the part that matters — none of the UTR / NI / date of
 * birth / address fields that components/cis-documents/CisUploadForm.tsx collects.
 * That form is the identity-bearing submission behind the tokenised link and stays
 * exactly as it is; this one collects documents from a subbie who is mid-journey and
 * has not yet seen their refund figure.
 *
 * It also mounts NO DeclarationGate. The four declaration statements are about the
 * return being prepared, not about handing over a statement, and they are already
 * recorded in two flows.
 *
 * The client guards are a courtesy; the route and store re-validate and are
 * authoritative — including the session↔lead binding, which is never checked here.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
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
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

// Consent is the only text-ish field, so the schema is one required boolean. The
// server re-validates and is authoritative.
const uploadSchema = z.object({
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your statements.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function CisStatementUploadForm({
  leadId,
  sessionId,
  onDone,
  onSkip,
}: {
  leadId: string;
  sessionId: string;
  /** Continue to the next step (the bank-statement upload). */
  onDone: () => void;
  /** Skip path — the link stays live, so this is not a dead end. */
  onSkip: () => void;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move focus
    // to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: { consent: false },
  });
  // Shared with the bank form and the tokenised CIS form, so "add in batches",
  // "remove one", "remove all" and the cap cannot drift between them.
  const selected = useSelectedFiles(MAX_STATEMENT_FILES);
  const files = selected.files;
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const consentGiven = form.watch("consent");

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    // The one place an empty selection IS an error — see the hook's `validate`.
    if (selected.validate()) return;

    const body = new FormData();
    body.set("leadId", leadId);
    body.set("sessionId", sessionId);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch("/api/cis-documents/statements", {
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

  if (sent) {
    return (
      <div className="p-2 text-center">
        {/* Decorative brandmark — aria-hidden, since the heading follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Next we&apos;ll ask for the bank
          statements that show what you spent on work.
        </p>
        <div className="mt-5">
          <Button type="button" onClick={onDone} className="w-auto">
            Continue →
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="p-1">
        <FormErrorSummary className="mb-4" />

        <h2 className="text-2xl font-bold">Send us your CIS statements</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          These are the monthly payment and deduction statements your contractor
          gives you — they show what you were paid and how much CIS came off. We
          need the ones covering 6 April 2025 to 5 April 2026.
        </p>

        <FormItem className="mt-4">
          <FormLabel>
            Statements{" "}
            <span className="text-muted-foreground font-normal">
              (PDF or photo — up to {MAX_STATEMENT_FILES} files,{" "}
              {MAX_STATEMENT_FILE_MB}MB each)
            </span>
          </FormLabel>
          <p
            id="cis-statement-upload-hint"
            className="text-muted-foreground -mt-1 text-xs leading-relaxed"
          >
            Usually one a month, so twelve for the year — but send whatever you
            have. You can add them in batches; they build up in the list below.
          </p>
          <FormControl>
            <Input
              type="file"
              multiple
              accept={ACCEPT}
              // See the note in StatementUploadForm: the stock Input is h-8 with
              // py-1, leaving a content box shorter than the 24px file button, so
              // the vertical padding is dropped and the button centred instead.
              className="cursor-pointer py-0 file:align-middle"
              disabled={selected.atLimit}
              aria-describedby="cis-statement-upload-hint"
              onChange={(e) => {
                selected.add(e.target.files);
                // Clear the native value so the SAME file can be picked again after
                // being removed; otherwise the change event never fires.
                e.target.value = "";
              }}
            />
          </FormControl>
          {selected.atLimit && (
            <p className="text-muted-foreground mt-1 text-xs">
              That&apos;s the maximum of {MAX_STATEMENT_FILES}. Remove one to
              swap it for another.
            </p>
          )}
          {selected.error && (
            <FieldError className="mt-1 font-medium">
              {selected.error}
            </FieldError>
          )}

          <SelectedFiles
            files={files}
            maxFiles={MAX_STATEMENT_FILES}
            onRemove={selected.remove}
            onClear={selected.clear}
          />
        </FormItem>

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
          <Button
            type="button"
            variant="subtle-link"
            className="w-full"
            onClick={onSkip}
          >
            I&apos;ll do this later
          </Button>
        </div>
      </form>
    </Form>
  );
}
