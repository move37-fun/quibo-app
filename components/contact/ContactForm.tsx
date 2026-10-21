"use client";

/**
 * Contact Us capture form (client island).
 *
 * Mirrors the lead-capture step in components/Calculator.tsx: react-hook-form +
 * zod for client-side validation, shadcn Form primitives, and a fetch POST to
 * /api/contact (NOT an HTML form action; no browser storage). Shows a friendly
 * success panel on 201 and an inline error otherwise. Pure capture — a real
 * person follows up; no automated email yet.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { TradeQuestion } from "@/components/forms/TradeQuestion";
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
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadZone } from "@/components/upload/DocumentUploadZone";
import { MAX_CONTACT_DOCUMENT_FILES } from "@/config/contact";
import { MAX_STATEMENT_FILE_MB } from "@/config/uploads";
import type { CaseContactDetails } from "@/lib/contact/case-details";
import { sanitizeEntryPoint, sanitizeSourcePage } from "@/lib/contact/source";
import { optionalTradeSchema } from "@/lib/leads/capture-trade";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

// Same shape as the server validates in app/api/contact/route.ts. Case support
// supplies saved contact fields and consent; general enquiries ask for them.
const contactSchema = z
  .object({
    name: z.string().trim().min(1, { message: "Please tell us your name." }),
    email: z
      .string()
      .trim()
      .min(1, { message: "Please add your email." })
      // Matches the server's looksLikeEmail check.
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, {
        message: "That email doesn't look right.",
      }),
    phone: z.string().trim().optional(),
    message: z
      .string()
      .trim()
      .min(1, { message: "Please add a short message." }),
    consent: z.boolean().refine((v) => v === true, {
      message: "Please tick the box so we can get back to you.",
    }),
  })
  .and(optionalTradeSchema);

type ContactValues = z.infer<typeof contactSchema>;

export function ContactForm({
  entryPoint = "contact-page",
  framed = true,
  documentOwnership,
  active = true,
  messageOnly = false,
  initialSavedDetails = null,
}: {
  entryPoint?: string;
  framed?: boolean;
  /** Optional verified case proof; general enquiries can also attach PDFs. */
  documentOwnership?: CaseOwnership;
  /** Dialogs defer private lookups until opened while keeping drafts mounted. */
  active?: boolean;
  /** The paid return scope enquiry asks only for the extra income amount. */
  messageOnly?: boolean;
  /** A paid receipt can supply previously verified contact details server-side. */
  initialSavedDetails?: CaseContactDetails | null;
} = {}) {
  const form = useForm<ContactValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(contactSchema),
    defaultValues: {
      name: initialSavedDetails?.name ?? "",
      email: initialSavedDetails?.email ?? "",
      phone: initialSavedDetails?.phone ?? "",
      tradeSelection: "",
      selfDescribedTrade: "",
      message: "",
      consent: Boolean(initialSavedDetails),
    },
  });
  // Server/network failures aren't field-level — surfaced above the button.
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [savedDetails, setSavedDetails] = useState<CaseContactDetails | null>(
    initialSavedDetails,
  );
  const [loadingDetails, setLoadingDetails] = useState(
    Boolean(documentOwnership && !initialSavedDetails),
  );
  const ownershipKey = documentOwnership
    ? JSON.stringify(documentOwnership)
    : null;
  useEffect(() => {
    if (!ownershipKey || !active || initialSavedDetails) return;
    let current = true;
    // The case proof controls the lookup; the returned details stay in form state
    // so an expiring link cannot erase a message already being drafted.
    void fetch("/api/contact/details", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ownership: JSON.parse(ownershipKey) }),
    })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((result: { details?: CaseContactDetails } | null) => {
        if (!current || !result?.details) return;
        setSavedDetails(result.details);
        form.reset({
          ...form.getValues(),
          name: result.details.name,
          email: result.details.email,
          phone: result.details.phone ?? "",
          consent: true,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (current) setLoadingDetails(false);
      });
    return () => {
      current = false;
    };
  }, [ownershipKey, active, form, initialSavedDetails]);
  const selected = useSelectedFiles(MAX_CONTACT_DOCUMENT_FILES);
  // General enquiries need a deliberate consent tick. Case enquiries reuse the
  // lead's saved contact permission and disclose that beside the send button.
  const consentGiven =
    savedDetails !== null || (!loadingDetails && form.watch("consent"));

  async function onSubmit(values: ContactValues) {
    setServerError(null);
    if (selected.files.length > 0 && selected.validate()) return;

    let result: { ok: boolean; id?: string; error?: string };
    try {
      const payload = {
        name: values.name,
        email: values.email,
        phone: values.phone || undefined,
        trade: savedDetails?.trade ?? undefined,
        tradeSelection: savedDetails ? undefined : values.tradeSelection,
        selfDescribedTrade:
          values.tradeSelection === "other"
            ? values.selfDescribedTrade
            : undefined,
        message: values.message,
        // Only a route template leaves the browser, never the private journey URL.
        sourcePage: sanitizeSourcePage(window.location.pathname),
        entryPoint: sanitizeEntryPoint(entryPoint),
        consent: savedDetails ? true : values.consent,
      };
      // Text-only general enquiries keep their JSON contract. Documents travel
      // with the same message in multipart, never as public or browser-supplied URLs.
      const multipart =
        documentOwnership || selected.files.length ? new FormData() : null;
      if (multipart) {
        for (const [key, value] of Object.entries(payload)) {
          if (value !== undefined && value !== null)
            multipart.set(key, String(value));
        }
        if (documentOwnership)
          multipart.set("ownership", JSON.stringify(documentOwnership));
        for (const file of selected.files) multipart.append("files", file);
      }
      const res = await fetch("/api/contact", {
        method: "POST",
        ...(multipart
          ? {}
          : { headers: { "Content-Type": "application/json" } }),
        body: multipart ?? JSON.stringify(payload),
      });
      result = await res.json();
      if (!res.ok) result.ok = false;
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
        {/* Decorative brandmark — aria-hidden, since the heading below carries it. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Thanks. Message received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          A real person will read this and get back to you, usually within a
          working day. No bots, no call centre.
        </p>
        {selected.files.length > 0 && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            Your message and documents have been received. We will reply by
            email.
          </p>
        )}
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={
          framed
            ? "flex flex-col gap-5 border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
            : "flex flex-col gap-5"
        }
      >
        <FormErrorSummary />

        {loadingDetails && active && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading your saved details…
          </p>
        )}

        <fieldset disabled={form.formState.isSubmitting} className="grid gap-4">
          {!messageOnly && !savedDetails && !loadingDetails && (
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Your name</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Full name"
                      autoComplete="name"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {!messageOnly && !savedDetails && !loadingDetails && (
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="you@example.com"
                      inputMode="email"
                      autoComplete="email"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {!messageOnly && !savedDetails && !loadingDetails && (
            <FormField
              control={form.control}
              name="phone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Phone{" "}
                    <span className="text-muted-foreground font-normal">
                      (optional)
                    </span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Mobile number"
                      inputMode="tel"
                      autoComplete="tel"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {!messageOnly && !savedDetails && !loadingDetails && (
            <TradeQuestion optional />
          )}

          <FormField
            control={form.control}
            name="message"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {messageOnly
                    ? "How much extra income did you earn?"
                    : "Message"}
                </FormLabel>
                <FormControl>
                  <Textarea
                    placeholder={
                      messageOnly
                        ? "Tell us how much extra income you earned."
                        : "Tell us how we can help."
                    }
                    className="min-h-28"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {!messageOnly && (
            <DocumentUploadZone
              variant="field"
              label="Supporting documents"
              description={`Attach documents that relate to your enquiry. PDF only, up to ${MAX_CONTACT_DOCUMENT_FILES} files, ${MAX_STATEMENT_FILE_MB}MB each.`}
              prompt="Add your supporting documents"
              optional
              files={selected.files}
              error={selected.error}
              maxFiles={MAX_CONTACT_DOCUMENT_FILES}
              disabled={selected.atLimit || form.formState.isSubmitting}
              accept="application/pdf"
              onFiles={selected.add}
              onRemove={selected.remove}
              onClear={selected.clear}
            />
          )}
        </fieldset>

        {!messageOnly && !savedDetails && !loadingDetails && (
          <FormField
            control={form.control}
            name="consent"
            render={({ field }) => (
              <FormItem orientation="horizontal">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                </FormControl>
                <FieldContent>
                  <FormLabel className="text-muted-foreground font-normal leading-snug">
                    I&apos;m happy for Quibo to use these details to reply to
                    me.
                  </FormLabel>
                  <FormMessage />
                </FieldContent>
              </FormItem>
            )}
          />
        )}

        {savedDetails && (
          <p className="text-xs text-muted-foreground">
            We will use your saved contact details to reply.
          </p>
        )}

        {messageOnly && !savedDetails && !loadingDetails && (
          <p role="alert" className="text-sm text-destructive">
            We couldn&apos;t load your saved contact details. Refresh this page
            to try again.
          </p>
        )}

        {serverError && (
          <FieldError className="font-medium">{serverError}</FieldError>
        )}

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
          ) : selected.files.length > 0 ? (
            "Send message and documents"
          ) : (
            "Send message"
          )}
        </Button>
      </form>
    </Form>
  );
}
