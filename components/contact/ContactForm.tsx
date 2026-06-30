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

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { TRADES } from "@/config/trades";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "That email doesn't look right." }),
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

// Textarea matches the shadcn Input look (there's no shadcn Textarea in the repo).
const textareaClass =
  "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 aria-invalid:border-destructive flex min-h-28 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

export function ContactForm() {
  const form = useForm<ContactValues>({
    resolver: zodResolver(contactSchema),
    defaultValues: { name: "", email: "", phone: "", trade: "", message: "", consent: false },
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
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold">
          ✓
        </span>
        <h2 className="mt-4 text-xl font-bold">Thanks — message received</h2>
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
        className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
      >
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
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input
                    placeholder="you@example.com"
                    inputMode="email"
                    autoComplete="email"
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
            name="phone"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Phone <span className="text-muted-foreground font-normal">(optional)</span>
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Mobile number"
                    inputMode="tel"
                    autoComplete="tel"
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
            name="trade"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Your trade <span className="text-muted-foreground font-normal">(optional)</span>
                </FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="h-11 w-full">
                      <SelectValue placeholder="Select your trade" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {NAMED_TRADES.map((t) => (
                      <SelectItem key={t.id} value={t.id} className="capitalize">
                        {t.name}
                      </SelectItem>
                    ))}
                    <SelectItem value="other">Other / not sure</SelectItem>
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
                  <textarea
                    placeholder="Tell us how we can help."
                    className={textareaClass}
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
                  I&apos;m happy for Quibo to use these details to reply to me.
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
          {form.formState.isSubmitting ? "Sending…" : "Send message"}
        </Button>
      </form>
    </Form>
  );
}
