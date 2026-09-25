"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { TextField } from "@/components/forms/TextField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
} from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Spinner } from "@/components/ui/spinner";
import { WAITLIST_WHATSAPP_NOTICE } from "@/config/consent-statements";
import { normalizeE164 } from "@/lib/admin/phone";

const captureSchema = z.object({
  name: z.string().trim().min(1, "Please enter your name."),
  mobile: z
    .string()
    .trim()
    .refine((value) => normalizeE164(value) !== null, {
      message: "Enter a valid phone number for your WhatsApp link.",
    }),
  email: z
    .string()
    .trim()
    .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
      message: "Please enter a valid email address.",
    }),
  consent: z.boolean().refine((value) => value === true, {
    message: "Please tick the box so we can get back to you.",
  }),
});

type CaptureValues = z.infer<typeof captureSchema>;

export function WaitlistCapture({
  monthlyPay,
  estimateInputs,
  onBack,
  onDone,
}: {
  monthlyPay: number;
  estimateInputs?: Partial<
    Record<
      "cis" | "materials" | "expenses" | "assetPurchases" | "assetDisposals",
      number
    >
  >;
  onBack: () => void;
  onDone: () => void;
}) {
  const form = useForm<CaptureValues>({
    resolver: zodResolver(captureSchema),
    shouldFocusError: false,
    defaultValues: { name: "", mobile: "", email: "", consent: false },
  });
  const [serverError, setServerError] = useState<string | null>(null);
  const consentGiven = form.watch("consent");

  async function onSubmit(values: CaptureValues) {
    setServerError(null);
    try {
      const ref = new URLSearchParams(window.location.search)
        .get("ref")
        ?.slice(0, 120);
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name,
          mobile: values.mobile,
          email: values.email,
          consent: values.consent,
          monthlyPay,
          estimateInputs,
          ref,
        }),
      });
      if (!response.ok) throw new Error("capture_failed");
      onDone();
    } catch {
      setServerError(
        "We couldn't save your place. Please check your details and try again.",
      );
    }
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        aria-label="Join the Quibo waitlist"
      >
        <FormErrorSummary className="mb-4" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold">Save your place</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Get 50% off the launch price once pricing is announced.
            </p>
          </div>
          <Button
            type="button"
            variant="subtle-link"
            className="w-auto"
            onClick={onBack}
          >
            Edit estimate
          </Button>
        </div>
        <FieldGroup className="mt-4">
          <TextField
            control={form.control}
            name="name"
            label="Full name"
            placeholder="e.g. John Smith"
            autoComplete="name"
          />
          <TextField
            control={form.control}
            name="mobile"
            label="Phone number"
            description="UK mobile number, starting 07 or +44."
            inputMode="tel"
            autoComplete="tel"
          />
          <TextField
            control={form.control}
            name="email"
            label="Email address"
            placeholder="e.g. you@example.com"
            inputMode="email"
            autoComplete="email"
          />
        </FieldGroup>
        <p className="text-muted-foreground mt-4 text-sm">
          Monthly pay after CIS:{" "}
          <strong className="text-foreground">
            £{monthlyPay.toLocaleString("en-GB")}
          </strong>
        </p>
        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-4">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(value) => field.onChange(value === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  {WAITLIST_WHATSAPP_NOTICE.text}
                </FormLabel>
                <FieldDescription>
                  See our{" "}
                  <Link
                    href="/privacy"
                    className="underline underline-offset-4"
                  >
                    Privacy Policy
                  </Link>{" "}
                  for what we do with your details.
                </FieldDescription>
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
          className="mt-5 w-full"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Saving your place…
            </>
          ) : (
            "Save my place"
          )}
        </Button>
        <p className="text-muted-foreground mt-3 text-center text-xs">
          Free to join. No card or payment now.
        </p>
      </form>
    </Form>
  );
}
