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
import { type Control, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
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
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";
import {
  SA_PDF_TEMPLATE_VERSION,
  SA100_TR2_QUESTIONS,
  type Sa100Tr2QuestionKey,
} from "@/config/hmrc-pdf-layout";
import { isValidNino, isValidUtr } from "@/lib/cis-documents/validation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";

/** The optional repayment block (SA100 boxes 4–7) — all four, or none. */
const BANK_FIELDS = [
  "bankName",
  "accountHolder",
  "sortCode",
  "accountNumber",
] as const;

/** Longest business description that still fits SA103S box 1 (mirrors the route's limit). */
const MAX_BUSINESS_DESCRIPTION = 60;

/** Strip the spaces/dashes people type into sort codes before counting digits. */
const digitsOnly = (v: string) => v.replace(/[\s-]/g, "");

/**
 * A date inside the tax year the form covers — mirrors the route's `asTradingDate` so the
 * client and server agree on what SA103S boxes 5 and 6 will accept. ISO dates compare as
 * strings, and `<input type="date">` already gives us the ISO shape.
 */
const isTradingDate = (v: string | undefined): boolean =>
  Boolean(
    v &&
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      v >= SA103S_TAX_YEAR_START &&
      v <= SA103S_TAX_YEAR_END,
  );

/** An unanswered Yes/No question. Never a default — see the trading questions below. */
const UNANSWERED = "";

// Shared CTA / link styling — matches Calculator.tsx and the sibling file-help steps.
const ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold";
const linkClass =
  "mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4";

// SA100 personal details. UTR/NI reuse the SAME validators as the CIS upload flow
// (lib/cis-documents/validation) so client and server rules can't drift. Address line2 is
// optional; everything else is required for a postable return.
const prepareSchema = z
  .object({
    fullName: z.string().trim().min(1, "Please enter your full name."),
    utr: z.string().trim().refine(isValidUtr, {
      message: "That UTR doesn't look right — it should be 10 digits.",
    }),
    nino: z.string().trim().refine(isValidNino, {
      message: "That National Insurance number doesn't look right.",
    }),
    // <input type="date"> gives us ISO "YYYY-MM-DD" already; the route re-checks it is a real
    // calendar date and a plausible age.
    dateOfBirth: z
      .string()
      .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()), {
        message: "Please enter your date of birth.",
      }),
    addressLine1: z
      .string()
      .trim()
      .min(1, "Please enter the first line of your address."),
    addressLine2: z.string().trim().max(120).optional(),
    town: z.string().trim().min(1, "Please enter your town or city."),
    postcode: z.string().trim().min(1, "Please enter your postcode."),
    // SA103S box 2 — its own question, not a copy of `postcode`. Prefilled from the
    // correspondence postcode in the UI so it is one keystroke for a subbie working from home,
    // but still an answer they gave: their business address need not be their home.
    businessPostcode: z
      .string()
      .trim()
      .min(1, "Please enter the postcode of your business address."),
    businessDescription: z
      .string()
      .trim()
      .min(1, "Please say what work you do.")
      .max(
        MAX_BUSINESS_DESCRIPTION,
        `Please keep this under ${MAX_BUSINESS_DESCRIPTION} characters.`,
      ),
    // SA103S 5Q/6Q — "yes" | "no", REQUIRED, and their dates (boxes 5/6) required only when the
    // answer is Yes. All four are checked in the superRefine below rather than with field-level
    // refinements: a `.refine` here would narrow the inferred value type to "yes" | "no", which
    // the empty (deliberately unanswered) default then can't satisfy.
    startedInYear: z.string(),
    ceasedInYear: z.string(),
    startDate: z.string().trim().optional(),
    ceaseDate: z.string().trim().optional(),
    // The nine TR2 questions — "yes" | "no", all REQUIRED, none pre-selected. Declared
    // explicitly (rather than generated from SA100_TR2_QUESTIONS) so the inferred value type
    // names each field: adding a question to that list without adding it here is then a
    // compile error at the render loop, not a question silently left unasked. Same `z.string()`
    // + superRefine shape as 5Q/6Q above, and for the same reason — a `.refine` would narrow
    // the type to "yes" | "no", which the deliberately unanswered default cannot satisfy.
    employment: z.string(),
    selfEmployment: z.string(),
    partnership: z.string(),
    ukProperty: z.string(),
    foreign: z.string(),
    trusts: z.string(),
    capitalGains: z.string(),
    residence: z.string(),
    additionalInformation: z.string(),
    // Repayment block — optional, but all-or-nothing (see the superRefine below).
    bankName: z.string().trim().max(80).optional(),
    accountHolder: z.string().trim().max(80).optional(),
    sortCode: z.string().trim().optional(),
    accountNumber: z.string().trim().optional(),
  })
  .superRefine((v, ctx) => {
    // All nine TR2 questions must be answered. HMRC requires an X in Yes or No against every
    // one of them, and — the reason this form asks at all — a default here is a statement the
    // subbie never made on a return they sign. What a "Yes" MEANS is not decided here: the
    // return is refused by app/api/prepared-return, which owns that judgement and its wording.
    for (const { key } of SA100_TR2_QUESTIONS) {
      if (v[key] !== "yes" && v[key] !== "no") {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Please answer Yes or No.",
        });
      }
    }
    // SA103S 5Q/6Q must each be answered — the form prints "you must put 'X' in one box" — and
    // a Yes must carry its date (box 5 / box 6), inside the tax year the question is about.
    for (const [answer, date, dateLabel] of [
      ["startedInYear", "startDate", "the date your business started"],
      ["ceasedInYear", "ceaseDate", "your final date of trading"],
    ] as const) {
      if (v[answer] !== "yes" && v[answer] !== "no") {
        ctx.addIssue({
          code: "custom",
          path: [answer],
          message: "Please answer Yes or No.",
        });
        continue;
      }
      if (v[answer] === "yes" && !isTradingDate(v[date])) {
        ctx.addIssue({
          code: "custom",
          path: [date],
          message: `Please give ${dateLabel}, between 6 April 2025 and 5 April 2026.`,
        });
      }
    }
    // Started AND ceased in the same year is legitimate, but only in that order.
    if (
      v.startedInYear === "yes" &&
      v.ceasedInYear === "yes" &&
      isTradingDate(v.startDate) &&
      isTradingDate(v.ceaseDate) &&
      (v.ceaseDate as string) < (v.startDate as string)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ceaseDate"],
        message: "This is before the date your business started.",
      });
    }

    // All four blank is the supported "don't fill boxes 4–7" case. Once ANY is filled we
    // require the rest, because a half-filled sort code on a posted return is worse than none.
    const filled = BANK_FIELDS.filter((k) => (v[k] ?? "").trim().length > 0);
    if (filled.length === 0) return;
    for (const k of BANK_FIELDS) {
      if (!(v[k] ?? "").trim()) {
        ctx.addIssue({
          code: "custom",
          path: [k],
          message: "Fill in all your bank details, or leave them all blank.",
        });
      }
    }
    if (v.sortCode && !/^\d{6}$/.test(digitsOnly(v.sortCode))) {
      ctx.addIssue({
        code: "custom",
        path: ["sortCode"],
        message: "A sort code is 6 digits.",
      });
    }
    if (v.accountNumber && !/^\d{8}$/.test(digitsOnly(v.accountNumber))) {
      ctx.addIssue({
        code: "custom",
        path: ["accountNumber"],
        message: "An account number is 8 digits.",
      });
    }
  });

type PrepareValues = z.infer<typeof prepareSchema>;

/**
 * One of the form's Yes/No questions — SA103S 5Q and 6Q, and the nine on SA100 page TR 2.
 * Renders the question in HMRC's own words with a Select whose placeholder shows until the
 * subbie picks — so "not answered yet" is visibly distinct from "No", and validation can insist
 * on a real choice. That distinction is the entire safety property here; see the schema.
 */
function YesNoField({
  control,
  name,
  question,
}: {
  control: Control<PrepareValues>;
  name: "startedInYear" | "ceasedInYear" | Sa100Tr2QuestionKey;
  question: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className="text-muted-foreground text-sm">
            {question}
          </FormLabel>
          <FormControl>
            <Select
              value={field.value || null}
              // Base UI clears to null; the schema works in strings, so map it back.
              onValueChange={(value) => field.onChange(value ?? UNANSWERED)}
            >
              <SelectTrigger className="h-11 w-full" aria-label={question}>
                <SelectValue placeholder="Choose Yes or No" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="no">No</SelectItem>
                <SelectItem value="yes">Yes</SelectItem>
              </SelectContent>
            </Select>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/**
 * SA103S box 5 / box 6 date, shown only when its question was answered Yes. `min`/`max` bound
 * the picker to the tax year the question is about, so the common mistake (a date from a
 * different year) is hard to make before validation has to catch it.
 */
function TradingDateField({
  control,
  name,
  label,
}: {
  control: Control<PrepareValues>;
  name: "startDate" | "ceaseDate";
  label: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className="text-muted-foreground text-sm">
            {label}
          </FormLabel>
          <FormControl>
            <Input
              type="date"
              min={SA103S_TAX_YEAR_START}
              max={SA103S_TAX_YEAR_END}
              className="h-11"
              aria-label={label}
              {...field}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export function PrepareReturnForm({
  figures,
  taxYear,
  businessDescription,
  onBack,
}: {
  /** The filing figures derived from the estimate in the parent (real expenses only). */
  figures: FilingFigures;
  /** Tax year the return is for — chosen upstream on the input step; shown, not re-asked. */
  taxYear: string;
  /** Default for SA103S box 1, from the calculator's trade. Editable — see the field below. */
  businessDescription: string;
  /** Return to the FileHelpIntro step. */
  onBack: () => void;
}) {
  const form = useForm<PrepareValues>({
    resolver: zodResolver(prepareSchema),
    defaultValues: {
      fullName: "",
      utr: "",
      nino: "",
      dateOfBirth: "",
      addressLine1: "",
      addressLine2: "",
      town: "",
      postcode: "",
      businessPostcode: "",
      businessDescription,
      // Deliberately UNANSWERED: pre-selecting "no" would answer a tax question for them.
      startedInYear: UNANSWERED,
      ceasedInYear: UNANSWERED,
      startDate: "",
      ceaseDate: "",
      // Same for all nine TR2 questions, and this is the change PR #213 was overruled to make:
      // we used to answer eight of them "No" for every subbie without asking. Built from the
      // canonical list so a new question defaults to unanswered rather than to `undefined`.
      ...(Object.fromEntries(
        SA100_TR2_QUESTIONS.map(({ key }) => [key, UNANSWERED]),
      ) as Record<Sa100Tr2QuestionKey, string>),
      bankName: "",
      accountHolder: "",
      sortCode: "",
      accountNumber: "",
    },
  });
  // Server/network failures aren't field-level — surfaced above the button (mirrors CaptureForm).
  const [serverError, setServerError] = useState<string | null>(null);

  async function onSubmit(values: PrepareValues) {
    setServerError(null);

    // Request the filled OFFICIAL HMRC SA100 + SA103S as a print-ready PDF (`?format=pdf`).
    // On success the response is a PDF blob; on failure the route returns JSON { error }.
    let res: Response;
    try {
      res = await fetch("/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personal: {
            fullName: values.fullName,
            utr: values.utr,
            nino: values.nino,
            dateOfBirth: values.dateOfBirth,
            address: {
              line1: values.addressLine1,
              // Omit line2 from the payload when blank so the generator skips the line.
              line2: values.addressLine2?.trim()
                ? values.addressLine2
                : undefined,
              town: values.town,
              postcode: values.postcode,
            },
            businessPostcode: values.businessPostcode,
            businessDescription: values.businessDescription,
            taxYear,
            // SA103S 5Q/6Q. The schema guarantees each is "yes" or "no" here, and that a "yes"
            // carries a valid in-year date; a date typed then switched back to "no" is dropped
            // rather than sent, so it can never reach box 5 / box 6.
            trading: {
              startedInYear: values.startedInYear === "yes",
              ceasedInYear: values.ceasedInYear === "yes",
              ...(values.startedInYear === "yes"
                ? { startDate: values.startDate }
                : {}),
              ...(values.ceasedInYear === "yes"
                ? { ceaseDate: values.ceaseDate }
                : {}),
            },
            // The nine TR2 answers, as booleans. Built from the canonical list so a question
            // cannot be asked on screen and then dropped from the payload — which would reach
            // the route as unanswered and be refused, rather than silently defaulting.
            // `=== "yes"` is safe only because the schema has already rejected anything that
            // is not "yes" or "no"; an unanswered question never gets this far.
            supplementaryPages: Object.fromEntries(
              SA100_TR2_QUESTIONS.map(({ key }) => [
                key,
                values[key] === "yes",
              ]),
            ),
            // Omit the whole block unless they filled it in — the schema already guarantees
            // it's either all present or all blank, so testing one field is enough.
            ...(values.sortCode?.trim()
              ? {
                  bankDetails: {
                    bankName: values.bankName,
                    accountHolder: values.accountHolder,
                    sortCode: digitsOnly(values.sortCode),
                    accountNumber: digitsOnly(values.accountNumber ?? ""),
                  },
                }
              : {}),
          },
          figures,
          // The declaration was already confirmed on the preceding step (the calculator
          // only reaches this form via DeclarationGate's onConfirmed, which requires all
          // four ticked), so every statement is true here. The prepared-return route is the
          // authoritative gate and re-validates these against the current version.
          declaration: {
            confirmations: Object.fromEntries(
              DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
            ),
            declarationVersion: DECLARATION_VERSION,
          },
        }),
      });
    } catch {
      setServerError("Network error. Please try again.");
      return;
    }

    if (
      !res.ok ||
      !res.headers.get("content-type")?.includes("application/pdf")
    ) {
      // Error responses are JSON { ok:false, error }; fall back to a generic message.
      const msg = await res
        .json()
        .then((b: { error?: string }) => b.error)
        .catch(() => undefined);
      setServerError(msg ?? "Something went wrong. Please try again.");
      return;
    }

    // Download the PDF via a temporary blob URL + programmatic anchor click, so the subbie
    // gets a real file to print, sign and post (no pop-up to be blocked).
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // Hyphenated: taxYear is "2025/26" and a "/" in a download filename is a path separator.
    a.download = `prepared-tax-return-${taxYear.replace(/\//g, "-")}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Revoke shortly after so the download has started (immediate revoke can race it).
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // We hold one year of official templates and one signed-off box map, so any other year can't
  // be prepared. Say so BEFORE they fill anything in, rather than letting the route 400 them
  // after the work. Normalised because the selector uses "2025/26" and the form year "2025-26".
  if (taxYear.replace(/\//g, "-") !== SA_PDF_TEMPLATE_VERSION) {
    const supported = SA_PDF_TEMPLATE_VERSION.replace("-", "/");
    return (
      <div>
        <h2 className="text-2xl font-bold">
          We can&apos;t prepare that year yet
        </h2>
        <p className="text-muted-foreground mt-2 text-sm">
          You chose the {taxYear} tax year, but we can only prepare the official
          SA100 and SA103S for {supported} at the moment — those are the forms
          we hold. For {taxYear} you can file free at gov.uk, or ask an
          accountant.
        </p>
        <Button
          type="button"
          variant="link"
          onClick={onBack}
          className={linkClass}
        >
          Back
        </Button>
      </div>
    );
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
          {/* HMRC asks for date of birth on SA100 box 1 — a date input so the value is
              already ISO and there's no DD/MM vs MM/DD ambiguity to get wrong. */}
          <FormField
            control={form.control}
            name="dateOfBirth"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-muted-foreground text-sm">
                  Date of birth
                </FormLabel>
                <FormControl>
                  <Input
                    type="date"
                    autoComplete="bday"
                    className="h-11"
                    aria-label="Date of birth"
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
          {/* SA103S box 2. Its OWN question, at Aaron's request ("please add that as a question
              too"), not a silent copy of the postcode above — a subbie's business address need
              not be their home. Prefilled from the correspondence postcode on first blur so the
              common "I work from home" case is one keystroke, while still being an answer they
              gave rather than one we assumed. */}
          <FormField
            control={form.control}
            name="businessPostcode"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-muted-foreground text-sm">
                  Postcode of your business address
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Postcode"
                    autoComplete="off"
                    className="h-11"
                    aria-label="Postcode of your business address"
                    {...field}
                    onFocus={() => {
                      // Only ever fills an EMPTY field, so it can never overwrite something
                      // they typed. Leaves the value dirty and editable either way.
                      if (!field.value.trim()) {
                        const home = form.getValues("postcode").trim();
                        if (home) form.setValue("businessPostcode", home);
                      }
                    }}
                  />
                </FormControl>
                <FormDescription>
                  If you work from home, this is your home postcode.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          {/* SA103S box 1. Pre-filled from the trade they picked, but editable — the generic
              "other" trade would otherwise describe everyone as "Subcontractor". */}
          <FormField
            control={form.control}
            name="businessDescription"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-muted-foreground text-sm">
                  What work do you do?
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="e.g. Plumber"
                    autoComplete="off"
                    className="h-11"
                    aria-label="What work do you do"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* SA103S 5Q/6Q and their dates (boxes 5/6). The form's own wording is used verbatim,
            because these are tax questions and paraphrasing risks changing what they ask. Both
            are required with nothing pre-selected: the form says "you must put 'X' in one box",
            and answering for the subbie would put a statement they never made on a return they
            sign. Most traded all year and answer No to both, which leaves boxes 5/6 blank. */}
        <div className="mt-6">
          <h3 className="text-base font-bold">When did you trade?</h3>
          <p className="text-muted-foreground mt-1 text-sm">
            The form asks these two questions about the {taxYear} tax year (6
            April 2025 to 5 April 2026). If you were working as a subcontractor
            for the whole year, the answer is No to both.
          </p>
          <div className="mt-3 grid gap-3">
            <YesNoField
              control={form.control}
              name="startedInYear"
              question="Did this business start after 5 April 2025?"
            />
            {form.watch("startedInYear") === "yes" && (
              <TradingDateField
                control={form.control}
                name="startDate"
                label="Date your business started"
              />
            )}
            <YesNoField
              control={form.control}
              name="ceasedInYear"
              question="Did this business cease before 6 April 2026?"
            />
            {form.watch("ceasedInYear") === "yes" && (
              <TradingDateField
                control={form.control}
                name="ceaseDate"
                label="Your final date of trading"
              />
            )}
          </div>
        </div>

        {/* The nine TR2 questions. ASKED, not answered for them — Aaron, 6 Aug 2026: "We need
            to ask the client and anything other than a no at this stage we cannot proceed."
            Before that, the generator ticked "No" against eight of these for every subbie, so
            anyone with a PAYE job signed a return denying their employment income.

            Rendered from SA100_TR2_QUESTIONS so the screen cannot drift from the list the
            layout and the API both key off, and each carries the form's own heading verbatim —
            these are tax questions, and paraphrasing risks changing what is being asked. The
            copy says plainly what a Yes means, because a subbie who reads "we can't prepare
            this" AFTER answering has every incentive to go back and change the answer. */}
        <div className="mt-6">
          <h3 className="text-base font-bold">What makes up your return?</h3>
          <p className="text-muted-foreground mt-1 text-sm">
            Page TR 2 of the return asks these nine questions, and HMRC needs an
            answer to every one. Answer them honestly — if any answer other than
            Self-employment is Yes, your return needs extra pages we can&apos;t
            prepare yet, and we&apos;ll tell you who to speak to. Most
            subcontractors answer Yes to Self-employment and No to the rest.
          </p>
          <div className="mt-3 grid gap-3">
            {SA100_TR2_QUESTIONS.map(({ key, number, label }) => (
              <YesNoField
                key={key}
                control={form.control}
                name={key}
                question={`${number}. ${label}`}
              />
            ))}
          </div>
        </div>

        {/* Repayment details — SA100 boxes 4–7. Genuinely optional: leaving them blank still
            produces a valid, postable return, so we say so rather than implying they're
            required. Nothing here is stored; it goes straight onto the PDF. */}
        <div className="mt-6">
          <h3 className="text-base font-bold">
            Where should HMRC send your refund?
          </h3>
          <p className="text-muted-foreground mt-1 text-sm">
            Optional. Fill this in and we&apos;ll complete the bank boxes on
            your return. Leave it blank and HMRC will arrange your refund
            another way — you can also write it on by hand later.
          </p>
          <div className="mt-3 grid gap-3">
            <FormField
              control={form.control}
              name="bankName"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      placeholder="Name of bank or building society"
                      autoComplete="off"
                      className="h-11"
                      aria-label="Name of bank or building society"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="accountHolder"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      placeholder="Name of account holder"
                      autoComplete="off"
                      className="h-11"
                      aria-label="Name of account holder"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="sortCode"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      placeholder="Sort code (6 digits)"
                      inputMode="numeric"
                      autoComplete="off"
                      className="h-11"
                      aria-label="Branch sort code"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="accountNumber"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      placeholder="Account number (8 digits)"
                      inputMode="numeric"
                      autoComplete="off"
                      className="h-11"
                      aria-label="Account number"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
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
