"use client";

/**
 * CIS document upload form (client island).
 *
 * Mirrors components/contact/ContactForm.tsx: react-hook-form + zod for the text fields,
 * shadcn Form primitives, a fetch POST to /api/cis-documents/submit, and a friendly
 * success panel. Files are held OUTSIDE the form (react-hook-form doesn't bind file
 * inputs cleanly) in the shared `useSelectedFiles` hook, which the bank-statement form
 * uses too, and assembled into a multipart FormData on submit — the browser sets the
 * Content-Type/boundary, so we never set it manually.
 *
 * Only the opaque `token` is passed in from the server page — no PII, nothing in the URL.
 * The client guards are a courtesy; the server (route + store + DB) re-validates and is
 * authoritative.
 *
 * Compliance step: the subbie's terminal action is gated by DeclarationGate (Aaron's
 * four-statement pre-submit declaration). The form is a small step machine —
 * "form" → "declaration" → "finalizing" — so a return_declarations row is always
 * persisted BEFORE any document is submitted. The gate POSTs /api/return-declaration
 * itself and only calls onConfirmed once a row exists; onConfirmed is the seam that
 * fires the actual document submit. On declaration failure the gate blocks and does not
 * advance, so no case can reach /api/cis-documents/submit without a declaration first.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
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
import { NextStepsPanel } from "@/components/upload/NextStepsPanel";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import {
  isNonEmptyText,
  isValidDob,
  isValidPostcode,
  isValidUkPhone,
  NINO_RE,
  normaliseNino,
  UTR_RE,
} from "@/lib/cis-documents/validation";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

// Same rules the server enforces (lib/cis-documents/validation.ts), kept friendly for a
// non-technical tradesperson. The SA100 page TR 1 identity fields reuse the shared
// validators so the client guard can't drift from the server.
const uploadSchema = z.object({
  fullName: z
    .string()
    .trim()
    .refine(isNonEmptyText, { message: "Please enter your full name." }),
  dateOfBirth: z.string().refine(isValidDob, {
    message: "Enter your date of birth (you must be 16 or over).",
  }),
  address: z
    .string()
    .trim()
    .refine(isNonEmptyText, { message: "Please enter your address." }),
  postcode: z
    .string()
    .trim()
    .refine(isValidPostcode, { message: "That postcode doesn't look right." }),
  phone: z.string().trim().refine(isValidUkPhone, {
    message: "That phone number doesn't look right.",
  }),
  utr: z
    .string()
    .trim()
    .regex(UTR_RE, { message: "Your UTR should be 10 digits." }),
  ni: z
    .string()
    .trim()
    .refine((v) => NINO_RE.test(normaliseNino(v)), {
      message:
        "That National Insurance number doesn't look right (e.g. QQ123456C).",
    }),
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your documents.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

// Which flow this declaration came from — stored on the return_declarations row as
// evidence. The token client has no leadId/product (no PII crosses to the client), so
// only `source` is threaded through; both other fields are optional server-side.
const DECLARATION_SOURCE = "cis-upload";

// Terminal action is gated: the CIS form no longer submits directly. "form" collects the
// fields, "declaration" shows the compliance gate (which persists the declaration), and
// "finalizing" runs the actual document submit once the declaration is on record.
type Step = "form" | "declaration" | "finalizing";

export function CisUploadForm({
  token,
  accountsEnabled = false,
}: {
  token: string;
  /**
   * Whether the customer dashboard exists in this environment. Evaluated
   * SERVER-side in app/upload/[token]/page.tsx (CUSTOMER_DASHBOARD_ENABLED) and
   * prop-drilled straight through to NextStepsPanel — never read from client
   * env. See NextStepsPanel's own doc for why this gates only its CTA.
   */
  accountsEnabled?: boolean;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: {
      fullName: "",
      dateOfBirth: "",
      address: "",
      postcode: "",
      phone: "",
      utr: "",
      ni: "",
      consent: false,
    },
  });
  // The selection, its dedupe rule and its cap all live in the shared hook, which
  // the bank-statement form uses too. Before this the CIS form REPLACED the whole
  // selection on every pick, which is the worse default on the form that needs it
  // more: a subbie gets a CIS statement per month from every contractor, so a second
  // pick silently discarding the first lost real documents with nothing on screen to
  // say so.
  const selected = useSelectedFiles(MAX_STATEMENT_FILES);
  const files = selected.files;
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [step, setStep] = useState<Step>("form");
  // Captured at the form→declaration transition so submitDocuments() has the validated
  // text fields even though the form inputs are unmounted on later steps.
  const [values, setValues] = useState<UploadValues | null>(null);
  const consentGiven = form.watch("consent");

  // Step 1: validate the CIS fields, then advance to the declaration gate. Nothing is
  // submitted here — the gate must persist a declaration first.
  function onSubmit(vals: UploadValues) {
    setServerError(null);

    // The one place an empty selection IS an error — see the hook's `validate`.
    if (selected.validate()) return;

    setValues(vals);
    setStep("declaration");
  }

  // The flow's original terminal action, now fired only from the gate's onConfirmed —
  // i.e. after a return_declarations row is persisted. Safe to retry on failure: the
  // token is not burned until the server-side encryption RPC succeeds.
  async function submitDocuments() {
    if (!values) return;
    setServerError(null);

    const body = new FormData();
    body.set("token", token);
    body.set("utr", values.utr);
    body.set("ni", values.ni);
    // SA100 page TR 1 identity fields (snake_case keys the route reads).
    body.set("full_name", values.fullName);
    body.set("date_of_birth", values.dateOfBirth);
    body.set("address", values.address);
    body.set("postcode", values.postcode);
    body.set("phone", values.phone);
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch("/api/cis-documents/submit", {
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

  // Success state: the route to payment, not the old dead-end "thank you" card.
  // The upload page was a cul-de-sac with only a footnote onward — see
  // NextStepsPanel's file header for why this join exists. `token` is the same
  // opaque value this form already received; sign-in-link uses it to identify
  // the lead, and nothing else about them crosses to the client.
  if (sent) {
    return <NextStepsPanel token={token} accountsEnabled={accountsEnabled} />;
  }

  // Step 2: the compliance gate. It POSTs /api/return-declaration and only calls
  // onConfirmed once a return_declarations row is persisted — so onConfirmed (the doc
  // submit) can never run without a declaration on record. On declaration failure the
  // gate surfaces its own error and does not advance.
  if (step === "declaration") {
    return (
      <DeclarationGate
        source={DECLARATION_SOURCE}
        onConfirmed={() => {
          // Move off the gate first so its "Confirm and submit" can't be re-clicked
          // (which would persist a second declaration), then run the doc submit.
          setStep("finalizing");
          void submitDocuments();
        }}
      />
    );
  }

  // Step 3: the declaration is recorded; run the actual document submit. Only the doc
  // submit is retried on failure — the declaration already exists and is not re-POSTed.
  if (step === "finalizing") {
    return (
      <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
        {serverError ? (
          <>
            <h2 className="text-xl font-bold">
              We couldn&apos;t send your documents
            </h2>
            <FieldError className="mx-auto mt-2 max-w-sm font-medium">
              {serverError}
            </FieldError>
            <Button
              type="button"
              onClick={() => void submitDocuments()}
              className="mt-5 w-auto"
            >
              Try again
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Sending your documents…
          </p>
        )}
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
      >
        <FormErrorSummary className="mb-4" />

        <div className="grid gap-4">
          <FormField
            control={form.control}
            name="fullName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Full name</FormLabel>
                <FormControl>
                  <Input
                    placeholder="As on your tax records"
                    autoComplete="name"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="dateOfBirth"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Date of birth</FormLabel>
                <FormControl>
                  <Input type="date" autoComplete="bday" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="address"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Address</FormLabel>
                <FormControl>
                  <Input
                    placeholder="House and street"
                    autoComplete="street-address"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="postcode"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Postcode</FormLabel>
                <FormControl>
                  <Input
                    placeholder="e.g. SW1A 1AA"
                    autoComplete="postal-code"
                    autoCapitalize="characters"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="phone"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Phone number</FormLabel>
                <FormControl>
                  <Input
                    type="tel"
                    placeholder="Mobile or landline"
                    autoComplete="tel"
                    inputMode="tel"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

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
                (PDF or photo — up to {MAX_STATEMENT_FILES} files,{" "}
                {MAX_STATEMENT_FILE_MB}MB each)
              </span>
            </FormLabel>
            <FormControl>
              <Input
                type="file"
                multiple
                accept={ACCEPT}
                // The stock `h-8` input's 22px content box cannot hold a 24px
                // `file:h-6` button, so the vertical padding is dropped and the
                // button centred instead. This is the LAST stock file input in the
                // app: the three statement zones in the calculator journey moved to
                // components/upload/FileDropzone.tsx on 8 Sep 2026, and this one was
                // deliberately left out of that change — it is the identity-bearing
                // tokenised submission, and widening a UI swap into it would have
                // widened the diff into a flow nobody had asked about.
                className="cursor-pointer py-0 file:align-middle"
                disabled={selected.atLimit}
                onChange={(e) => {
                  selected.add(e.target.files);
                  // Clear the native value so the SAME file can be picked again
                  // after being removed. Without this the input still holds it, the
                  // change event never fires, and re-adding looks broken — which is
                  // the whole of "re-upload a file" as far as this form is concerned.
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

            {/* Replaces a bare "3 files ready to send", which told a subbie the
                count and nothing else — not WHICH files, so an accidental
                duplicate or a wrong month could not be spotted before sending. */}
            <SelectedFiles
              files={files}
              maxFiles={MAX_STATEMENT_FILES}
              onRemove={selected.remove}
              onClear={selected.clear}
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
                  I agree to Quibo securely storing these documents to check my
                  CIS refund.
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <Button
          type="submit"
          disabled={form.formState.isSubmitting || !consentGiven}
          className="w-full mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Checking…
            </>
          ) : (
            "Continue"
          )}
        </Button>
      </form>
    </Form>
  );
}
