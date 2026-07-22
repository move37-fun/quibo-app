"use client";

/**
 * "Prepare my return to print & post" form (client island) — the PII-collection step reached
 * from FileHelpIntro, behind the PAPER_POST_FLOW_ENABLED gate. It collects the SA100 personal
 * details the generator needs (name / UTR / NI / address), then POSTs them together with the
 * figures already in calculator state to /api/prepared-return, which returns a print-ready
 * HTML the subbie opens, checks, signs and posts themselves. Software-not-agent: we prepare
 * the figures, they file.
 *
 * PII HANDLING: the personal details live only in this form's state and the one request — they
 * are never sent to analytics and never persisted (the route is stateless). The tax year and
 * figures are passed in from the parent; they were chosen/derived upstream, so this step does
 * not re-ask for them.
 *
 * Mirrors CaptureForm's react-hook-form + zod conventions and the FileHelpIntro / HmrcBoxGuide
 * success-panel layout so it stays in the existing design language.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { isValidNino, isValidUtr } from "@/lib/cis-documents/validation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";

// Shared CTA / link styling — matches Calculator.tsx and the sibling file-help steps.
const ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold";
const linkClass =
  "mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

// SA100 personal details. UTR/NI reuse the SAME validators as the CIS upload flow
// (lib/cis-documents/validation) so client and server rules can't drift. Address line2 is
// optional; everything else is required for a postable return.
const prepareSchema = z.object({
  fullName: z.string().trim().min(1, "Please enter your full name."),
  utr: z.string().trim().refine(isValidUtr, {
    message: "That UTR doesn't look right — it should be 10 digits.",
  }),
  nino: z.string().trim().refine(isValidNino, {
    message: "That National Insurance number doesn't look right.",
  }),
  addressLine1: z
    .string()
    .trim()
    .min(1, "Please enter the first line of your address."),
  addressLine2: z.string().trim().max(120).optional(),
  town: z.string().trim().min(1, "Please enter your town or city."),
  postcode: z.string().trim().min(1, "Please enter your postcode."),
});

type PrepareValues = z.infer<typeof prepareSchema>;

export function PrepareReturnForm({
  figures,
  taxYear,
  onBack,
}: {
  /** The filing figures derived from the estimate in the parent (real expenses only). */
  figures: FilingFigures;
  /** Tax year the return is for — chosen upstream on the input step; shown, not re-asked. */
  taxYear: string;
  /** Return to the FileHelpIntro step. */
  onBack: () => void;
}) {
  const form = useForm<PrepareValues>({
    resolver: zodResolver(prepareSchema),
    defaultValues: {
      fullName: "",
      utr: "",
      nino: "",
      addressLine1: "",
      addressLine2: "",
      town: "",
      postcode: "",
    },
  });
  // Server/network failures aren't field-level — surfaced above the button (mirrors CaptureForm).
  const [serverError, setServerError] = useState<string | null>(null);

  async function onSubmit(values: PrepareValues) {
    setServerError(null);

    let result: { ok: boolean; html?: string; error?: string };
    try {
      const res = await fetch("/api/prepared-return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personal: {
            fullName: values.fullName,
            utr: values.utr,
            nino: values.nino,
            address: {
              line1: values.addressLine1,
              // Omit line2 from the payload when blank so the generator skips the line.
              line2: values.addressLine2?.trim()
                ? values.addressLine2
                : undefined,
              town: values.town,
              postcode: values.postcode,
            },
            taxYear,
          },
          figures,
        }),
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    if (!result.ok || !result.html) {
      setServerError(result.error ?? "Something went wrong. Please try again.");
      return;
    }

    // Open the print-ready return in a new tab (blob URL) so the subbie can print it. If the
    // browser blocks the popup, surface a message rather than failing silently.
    const blob = new Blob([result.html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (!win) {
      URL.revokeObjectURL(url);
      setServerError(
        "We couldn't open your return — please allow pop-ups for this site and try again.",
      );
      return;
    }
    // Revoke shortly after so the new tab has loaded the document (immediate revoke can race
    // the load in some browsers).
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Prepare your return to post</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          We&apos;ll fill in your SA100 and SA103S for the {taxYear} tax year
          from your figures. You print it, check every box, sign it and post it
          to HMRC yourself — we don&apos;t file on your behalf.
        </p>

        <div className="mt-4 grid gap-3">
          <FormField
            control={form.control}
            name="fullName"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Full name"
                    autoComplete="name"
                    className="h-11"
                    aria-label="Full name"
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
                <FormControl>
                  <Input
                    placeholder="Unique Taxpayer Reference (UTR) — 10 digits"
                    inputMode="numeric"
                    autoComplete="off"
                    className="h-11"
                    aria-label="Unique Taxpayer Reference"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="nino"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="National Insurance number (e.g. AB123456C)"
                    autoComplete="off"
                    className="h-11"
                    aria-label="National Insurance number"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="addressLine1"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Address line 1"
                    autoComplete="address-line1"
                    className="h-11"
                    aria-label="Address line 1"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="addressLine2"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Address line 2 (optional)"
                    autoComplete="address-line2"
                    className="h-11"
                    aria-label="Address line 2"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="town"
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    placeholder="Town or city"
                    autoComplete="address-level2"
                    className="h-11"
                    aria-label="Town or city"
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
                <FormControl>
                  <Input
                    placeholder="Postcode"
                    autoComplete="postal-code"
                    className="h-11"
                    aria-label="Postcode"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {serverError && (
          <p className="text-destructive mt-3 text-sm font-medium">
            {serverError}
          </p>
        )}

        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className={ctaClass}
        >
          {form.formState.isSubmitting
            ? "Preparing…"
            : "Prepare my return to print"}
        </Button>
        <Button
          type="button"
          variant="link"
          onClick={onBack}
          className={linkClass}
        >
          Back
        </Button>

        <p className="text-muted-foreground mt-3 text-center text-xs">
          These figures are a preparation aid, not a filed return. Check every
          box against your own records before you sign and post it. You can also
          file free at gov.uk.
        </p>
      </form>
    </Form>
  );
}
