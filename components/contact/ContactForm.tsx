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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { TRADES } from "@/config/trades";
import { sanitizeEntryPoint, sanitizeSourcePage } from "@/lib/contact/source";

// Same shape as the server validates in app/api/contact/route.ts — kept friendly
// and plain for a non-technical tradesperson. name/email/message required;
// phone/trade optional; consent must be ticked.
const contactSchema = z.object({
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
  trade: z.string().optional(),
  message: z.string().trim().min(1, { message: "Please add a short message." }),
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can get back to you.",
  }),
});

type ContactValues = z.infer<typeof contactSchema>;

// Named trades lead the picker; the existing "other" trade is relabelled to the
// plain "Other / not sure" the brief asks for, so config/trades.ts stays the
// single source rather than duplicating an option here.
const NAMED_TRADES = TRADES.filter((t) => t.id !== "other");

/**
 * The picker's options, built once and used for BOTH the popup items and
 * `Select`'s `items` prop — Base UI resolves `<SelectValue/>` against `items`, and
 * without it the closed trigger printed the raw option value, so choosing
 * bricklayer read "brickie" and "Other / not sure" read "other".
 *
 * The label carries its own capital rather than leaning on a `capitalize` class:
 * the trade names in config/trades.ts are lowercase, and the class would have to
 * sit on the trigger, where it would also title-case the placeholder.
 */
const TRADE_OPTIONS: readonly { value: string; label: string }[] = [
  ...NAMED_TRADES.map((t) => ({
    value: t.id,
    label: t.name.charAt(0).toUpperCase() + t.name.slice(1),
  })),
  { value: "other", label: "Other / not sure" },
];

export function ContactForm({
  entryPoint = "contact-page",
  framed = true,
}: {
  entryPoint?: string;
  framed?: boolean;
} = {}) {
  const form = useForm<ContactValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(contactSchema),
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      trade: "",
      message: "",
      consent: false,
    },
  });
  // Server/network failures aren't field-level — surfaced above the button.
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Gate the submit button on the consent checkbox (UK GDPR — no pre-ticking,
  // and the consent action must be deliberate). zod also re-validates consent on
  // submit, so bypassing the disabled state still can't post without consent.
  const consentGiven = form.watch("consent");

  async function onSubmit(values: ContactValues) {
    setServerError(null);

    let result: { ok: boolean; id?: string; error?: string };
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name,
          email: values.email,
          phone: values.phone || undefined,
          trade: values.trade || undefined,
          message: values.message,
          // Only a route template leaves the browser, never the private journey URL.
          sourcePage: sanitizeSourcePage(window.location.pathname),
          entryPoint: sanitizeEntryPoint(entryPoint),
          consent: values.consent,
        }),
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
        {/* Decorative brandmark — aria-hidden, since the heading below carries it. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Thanks. Message received</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          A real person will read this and get back to you, usually within a
          working day. No bots, no call centre.
        </p>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={
          framed
            ? "border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
            : "space-y-4"
        }
      >
        <FormErrorSummary className="mb-4" />

        <div className="grid gap-4">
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

          <FormField
            control={form.control}
            name="trade"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Your trade{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </FormLabel>
                <Select
                  value={field.value}
                  items={TRADE_OPTIONS}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select your trade" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {TRADE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="message"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Message</FormLabel>
                <FormControl>
                  <Textarea
                    placeholder="Tell us how we can help."
                    className="min-h-28"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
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
                  I&apos;m happy for Quibo to use these details to reply to me.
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
              Sending…
            </>
          ) : (
            "Send message"
          )}
        </Button>
      </form>
    </Form>
  );
}
