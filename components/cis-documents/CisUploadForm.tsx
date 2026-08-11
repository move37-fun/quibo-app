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
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import {
  isNonEmptyText,
  isValidDob,
  isValidEmployerRef,
  isValidPostcode,
  isValidUkPhone,
  NINO_RE,
  normaliseNino,
  UTR_RE,
  validateStatementFiles,
} from "@/lib/cis-documents/validation";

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
  // Optional — blank is valid ("if you have one").
  employerRef: z.string().trim().refine(isValidEmployerRef, {
    message: "That employer reference doesn't look right.",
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

export function CisUploadForm({ token }: { token: string }) {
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
      employerRef: "",
      consent: false,
    },
  });
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [step, setStep] = useState<Step>("form");
  // Captured at the form→declaration transition so submitDocuments() has the validated
  // text fields even though the form inputs are unmounted on later steps.
  const [values, setValues] = useState<UploadValues | null>(null);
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

  // Step 1: validate the CIS fields, then advance to the declaration gate. Nothing is
  // submitted here — the gate must persist a declaration first.
  function onSubmit(vals: UploadValues) {
    setServerError(null);

    const filesProblem = validateStatementFiles(
      files.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    );
    if (filesProblem) {
      setFileError(filesProblem);
      return;
    }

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
    body.set("employer_ref", values.employerRef);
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

  if (sent) {
    return (
      <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold">
          ✓
        </span>
        <h2 className="mt-4 text-xl font-bold">Got it — thank you</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Your documents are with us securely. We&apos;ll check your CIS refund
          and a real person will be in touch.
        </p>
      </div>
    );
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
              size="cta"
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
                    size="lg"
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
                  <Input type="date" autoComplete="bday" size="lg" {...field} />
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
                    size="lg"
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
                    size="lg"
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
                    size="lg"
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
                    size="lg"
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
                    size="lg"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="employerRef"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Employer reference{" "}
                  <span className="text-muted-foreground font-normal">
                    (if you have one)
                  </span>
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Optional"
                    autoComplete="off"
                    size="lg"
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
                size="lg"
                className="cursor-pointer pt-2.5"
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
              <FieldError className="mt-1 font-medium">{fileError}</FieldError>
            )}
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
          size="cta"
          className="mt-5"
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
