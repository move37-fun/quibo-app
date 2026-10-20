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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { CAPTURE_TRADE_OPTIONS } from "@/config/capture-trades";
import { CONSENT } from "@/config/consent";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import type { TaxRegion } from "@/config/tax-rates";
import type { Trade } from "@/config/trades";
import { track } from "@/lib/analytics/track";
import { useConsent } from "@/lib/consent/context";
import {
  captureTradeName,
  captureTradeSchema,
} from "@/lib/leads/capture-trade";
import { getOrCreateFunctionalSessionId } from "@/lib/session";

/**
 * Screen 3 — lead capture.
 *
 * Owns its own schema: unlike the input step's, nothing outside this file references it.
 * The `lead_captured` event and the Meta Pixel `Lead` event both fire from here, AFTER
 * the lead is persisted and only in the success branch — that ordering is the point, so
 * do not hoist either into the container or ahead of the fetch.
 */

const captureSchema = z
  .object({
    name: z.string().trim().min(1, "Please enter your name."),
    mobile: z
      .string()
      .trim()
      .min(1, "Please enter your mobile number.")
      // Allow digits + the usual separators, but require at least 7 actual digits.
      .refine(
        (v) => /^[\d\s()+-]+$/.test(v) && v.replace(/\D/g, "").length >= 7,
        { message: "Please enter a valid mobile number: digits only." },
      ),
    email: z
      .string()
      .trim()
      .min(1, "Please enter your email.")
      .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
        message: "Please enter a valid email address.",
      }),
    consent: z.boolean().refine((v) => v === true, {
      message: "Please tick the box so we can get back to you.",
    }),
  })
  .and(captureTradeSchema);

type CaptureValues = z.infer<typeof captureSchema>;

/**
 * What a successful capture hands back to the container.
 *
 * WIDENED FROM A BARE LEAD ID (Task 4). The capture response carries two things
 * that exist nowhere else in the browser: the 90-day upload token and whether the
 * auth account was actually created (app/api/leads → lib/leads/provision.ts). An
 * object rather than three positional arguments so both ends read the same at the
 * call site, and so a fourth field never depends on argument order.
 *
 * WIDENED AGAIN INTO A UNION (Stage 2, Task 6), because an address already on file
 * creates no lead: there is no id, no token and no account, and a shape carrying
 * those fields as empty strings would let the container read them as if there
 * were. The union makes that a compile error instead.
 */
export type CaptureOutcome = CapturedOutcome | ReturningOutcome;

/** A NEW lead was inserted. The only outcome that is a conversion. */
export interface CapturedOutcome {
  /**
   * Absent on the returning branch, so `if (outcome.returning)` narrows. Declared
   * on both members rather than only the one that sets it: an optional property
   * missing from this side would not discriminate.
   */
  returning?: false;
  /** The new lead's id — empty string when the insert reported none. */
  leadId: string;
  /**
   * The upload token minted for this lead, absent when minting failed.
   *
   * ⚠️ A CREDENTIAL. It is passed in memory to the container, which posts it to our
   * own sign-in-link route; it must never be logged or persisted (resume.ts's
   * allow-list exists to keep exactly this out of sessionStorage).
   */
  token?: string;
  /**
   * Whether an auth account now exists for this address. REPORTED, never assumed:
   * provisioning is best-effort and never throws, so a 201 with no account is a
   * real outcome, and the done screen may only promise an account on `true`.
   */
  account: boolean;
}

/**
 * The address was already on file: NO lead was created and the journey link went
 * by WhatsApp to the number we already hold (app/api/leads' returning branch).
 */
export interface ReturningOutcome {
  returning: true;
  returnLinkStatus: "sent" | "recent" | "failed";
  /**
   * Where the link went, masked server-side to `•••0123` at most — enough for the
   * right person to recognise their own phone, and `null` when the lead has no
   * mobile on file.
   *
   * ⚠️ STILL PERSONAL DATA. Show it once, in the sentence on the acknowledgement,
   * and nowhere else: not in a heading, a `title`, an analytics payload or a URL.
   * This route is unauthenticated, so the mask is already the most anyone learns
   * by guessing an address; do not amplify it.
   */
  maskedMobile: string | null;
}

function CaptureStep({
  trade,
  town,
  refValue,
  taxYear,
  region,
  monthlyPay,
  cisDeducted,
  materials,
  expenses,
  assetPurchases,
  onBack,
  onCaptured,
}: {
  trade: Trade;
  town?: string;
  refValue?: string;
  /** Chosen tax year, persisted on the lead (capture-only; never affects the estimate). */
  taxYear: string;
  /**
   * Income tax regime the estimate was computed against, persisted on the lead.
   * Unlike taxYear this one DID affect the figures, so the accountant needs it to
   * reproduce what the subbie was shown.
   */
  region: TaxRegion;
  /**
   * The monthly pay figure the input step's estimate was computed from, as typed
   * (e.g. "3,000") — the same state ResultStep reads for its own display. Sent
   * verbatim to /api/leads, which parses it through parsedMonthlyPay, so the
   * stored figure is byte-identical to what produced the estimate this subbie
   * saw. Defaults to "" when the calculator never captured one (a restored
   * session with no submitted figures), which /api/leads treats as absent.
   */
  monthlyPay: string;
  /** Optional advanced figures the customer entered; absent means not answered. */
  cisDeducted?: number;
  materials?: number;
  expenses?: number;
  /** Capture-only capital items from the input step; sent with the lead if set. */
  assetPurchases?: number;
  onBack: () => void;
  /**
   * Called with everything the capture produced: the lead id (to bind the follow-on
   * upload step), the upload token and whether the account was created. See
   * `CaptureOutcome` — the token is a credential and reaches the browser only here.
   */
  onCaptured: (outcome: CaptureOutcome) => void;
}) {
  const form = useForm<CaptureValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move
    // focus to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(captureSchema),
    defaultValues: {
      name: "",
      mobile: "",
      email: "",
      consent: false,
      selfDescribedTrade: "",
      tradeSelection: trade.id === "other" ? "" : trade.id,
    },
  });
  // Server/network failures aren't field-level — surfaced above the button.
  const [serverError, setServerError] = useState<string | null>(null);
  // Cookie-consent for analytics/ads — gates the Meta Pixel Lead event below.
  // Distinct from the form's marketing-consent checkbox (`values.consent`).
  const { analyticsGranted } = useConsent();
  // Require deliberate consent and a valid trade before offering the next step.
  // Reuse submit validation so blank Other answers cannot enable the button.
  const consentGiven = form.watch("consent");
  const selectedTrade = form.watch("tradeSelection");
  const selfDescribedTrade = form.watch("selfDescribedTrade");
  const tradeIsValid = captureTradeSchema.safeParse({
    tradeSelection: selectedTrade,
    selfDescribedTrade,
  }).success;

  async function onSubmit(values: CaptureValues) {
    setServerError(null);

    // Mint the functional session id HERE, not at calculator mount. This is the
    // first moment the subbie has asked for anything — they are handing over
    // their details and will be offered the statement upload next, which is the
    // service this cookie exists to bind them to. Minting it earlier put a
    // cookie on every trade-page visitor before they had asked for or agreed to
    // anything. See lib/session.ts.
    const sessionId = getOrCreateFunctionalSessionId();

    // `token` and `account` are what provisioning reported, minted server-side for
    // this insert (see CaptureOutcome). Both are read straight out of the response
    // and handed up — neither is stored here.
    let result: {
      ok: boolean;
      id?: string;
      error?: string;
      token?: string;
      account?: boolean;
      /**
       * Set only by the returning branch of /api/leads, which answers 200 with
       * neither an id nor a token because it created no lead.
       */
      returning?: boolean;
      returnLinkStatus?: "sent" | "recent" | "failed";
      /** Where the link was sent, masked server-side; null when none is on file. */
      maskedMobile?: string | null;
    };
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product: trade.id,
          source: trade.slug,
          name: values.name,
          mobile: values.mobile,
          email: values.email,
          consent: values.consent,
          ref: refValue,
          // Stamped onto the lead so anonymous calc_done events join back to it.
          sessionId,
          // Capture metadata does not change the estimate's trade profile.
          tradeSelection: values.tradeSelection,
          selfDescribedTrade: captureTradeName(values),
          // The monthly figure the input step's estimate was computed from, as
          // typed. /api/leads parses it through the same helper the lead-form
          // route uses (parsedMonthlyPay) and persists it as
          // declaredMonthlyPay — a later task reads it to choose between the
          // estimate and upload links for a returning subbie. "" (no submitted
          // figures to restore from) is read there as absent, not as zero.
          monthlyPay,
          cisDeducted,
          materials,
          expenses,
          // Capture-only: which tax year the subbie is claiming for. Never affects
          // the estimate (always computed on the signed-off 2025/26 rates).
          taxYear,
          // Which income tax regime the estimate used. NOT capture-only — this one
          // moved the figures, so it is stored to reproduce them later.
          taxRegion: region,
          // Capture-only capital items; omitted from JSON when undefined. Never
          // used in the estimate — stored for the accountant's case-by-case call.
          assetPurchases,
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

    // RETURNING ADDRESS — NO LEAD WAS CREATED, SO NOTHING HERE IS A CONVERSION.
    //
    // Deliberately placed BEFORE the analytics block rather than widening its
    // condition: the next event added below then inherits the right behaviour by
    // default instead of depending on someone remembering this rule. `lead_captured`
    // and the Meta Pixel `Lead` event both assert a new signup, so firing either for
    // an address already on file counts one subbie as two — corrupting Meta's
    // bid optimisation and the reported CPA, and polluting
    // `lead_captured.consentAnalytics`, which is the measure of the Pixel's own
    // coverage (see CLAUDE.md, Analytics & Events).
    //
    // `maskedMobile` is coalesced to null rather than left undefined so the screen
    // has two states and not three: a destination we can name, or the honest
    // fallback wording. The journey link itself is sent by WhatsApp server-side; there is
    // no token in this response and nothing for the container to navigate to.
    if (result.returning) {
      onCaptured({
        returning: true,
        returnLinkStatus: result.returnLinkStatus ?? "failed",
        maskedMobile: result.maskedMobile ?? null,
      });
      return;
    }

    track(
      "lead_captured",
      {
        product: trade.id,
        source: trade.slug,
        town,
        ref: refValue,
        tradeSelection: values.tradeSelection,
        selfDescribedTrade: captureTradeName(values),
        // Which tax year the subbie is claiming for (capture-only metadata).
        taxYear,
        // Which income tax regime the estimate used, so Scottish and rUK cohorts
        // are separable in analytics.
        region,
        // Whether the Meta Pixel was allowed to see this signup — the SAME value
        // that gates the `Lead` event fired a few lines below, read once so the
        // two can never disagree. This is what makes the Pixel's coverage
        // knowable: the fraction of real captures carrying `true` IS the share
        // Meta sees, which is the number otherwise guessed at. `consent_choice`
        // cannot answer it — the accept rate among people who ANSWERED the banner
        // is a different quantity, and a choice made on a landing page carries no
        // joinable session. This field also counts the third group that event
        // cannot see at all: a visitor who never answered the banner (no Pixel,
        // no `consent_choice` row) lands here as `false`, correctly.
        consentAnalytics: analyticsGranted,
      },
      // Now we know the lead — link the event to it and the same session.
      { leadId: result.id },
    );

    // Meta Pixel Lead — fires ONLY with analytics/ads consent and ONLY after the
    // lead is persisted (this success branch). Bare event: never send refund,
    // income, CIS or any monetary/tax figure. No consent ⇒ don't fire, don't
    // queue. `window.fbq` exists only once MetaPixel has loaded (same gate).
    if (analyticsGranted) {
      window.fbq?.("track", CONSENT.LEAD_EVENT);
    }

    // Hand the outcome up: the lead id binds the bank-statement upload step, the
    // token authenticates the on-demand sign-in link, and the account flag decides
    // what the done screen is allowed to promise. `account` is compared to `true`
    // rather than coerced, so a missing field reads as "no account" — the honest
    // direction, since the alternative promises one that may not exist.
    onCaptured({
      leadId: result.id ?? "",
      token: result.token,
      account: result.account === true,
    });
  }

  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)}>
        <FormErrorSummary className="mb-4" />

        {/* "Your" figure, not "the" figure — this is the moment the subbie hands
            over his details, so the thing on offer has to be his (King, lesson 10:
            write to one reader). The fee sentence is reordered to put the free
            thing before the paid thing and drop the bare "free to check" fragment,
            which read as a hedge tacked onto a price rather than a statement in
            positive form (White, lesson 19). Same two facts, same order of
            magnitude of words. */}
        <h2 className="text-2xl font-bold">Want your exact figure?</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Leave your details and we&apos;ll work it out on your real numbers.
          Checking stays free: the flat £99 fee applies only if you go ahead.
        </p>

        {/* Placeholders are FORMAT EXAMPLES, never the field's name — the rule
            TextField's own doc states, because the label has to survive the customer
            typing into the box. Each one here earns its place by answering a question
            the label alone leaves open: "Full name" does not say whether a surname is
            wanted, and "Mobile number" does not say whether to include the leading 0.
            ⚠️ The number is in Ofcom's reserved drama range (07700 900xxx), so no
            placeholder in this product can be mistaken for, or dial, a real line. */}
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
            label="Mobile number"
            placeholder="e.g. 07700 900123"
            inputMode="tel"
            autoComplete="tel"
          />
          <TextField
            control={form.control}
            name="email"
            label="Email"
            placeholder="e.g. you@example.com"
            inputMode="email"
            autoComplete="email"
          />
          <FormField
            control={form.control}
            name="tradeSelection"
            render={({ field }) => (
              <FormItem>
                <FormLabel>What's your trade?</FormLabel>
                <Select
                  value={field.value}
                  items={CAPTURE_TRADE_OPTIONS}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger className="w-full" aria-required>
                      <SelectValue placeholder="Select your trade" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {CAPTURE_TRADE_OPTIONS.map((option) => (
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
          {selectedTrade === "other" && (
            <TextField
              control={form.control}
              name="selfDescribedTrade"
              label="Tell us your trade"
              placeholder="e.g. stone mason"
              autoComplete="off"
              maxLength={80}
              required
            />
          )}
        </FieldGroup>

        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-4">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  {/* Rendered from config so the exact wording is versioned: the lead row
                      records WEB_CONSENT_STATEMENT.version, so a future rewrite can't
                      retroactively change what past consents meant. */}
                  {WEB_CONSENT_STATEMENT.text}
                </FormLabel>
                {/* Art. 13 wants the privacy information reachable at the point of
                    collection, so this link has to live on this step and not only in the
                    footer. Deliberately OUTSIDE <FormLabel>: a link inside the label
                    would toggle the checkbox when clicked, and would fold "Privacy
                    Policy" into the box's accessible name — which must stay exactly the
                    wording recorded against the lead. */}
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
          disabled={
            form.formState.isSubmitting || !consentGiven || !tradeIsValid
          }
          className="w-full mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Sending…
            </>
          ) : (
            "Send me my exact figure"
          )}
        </Button>
        <Button
          type="button"
          variant="subtle-link"
          onClick={onBack}
          className="w-full mt-3"
        >
          Back to my estimate
        </Button>
      </form>
    </Form>
  );
}

export { CaptureStep };
