"use client";

/**
 * Pre-submit declaration gate (client island).
 *
 * The screen shown immediately before the Submit control on a return: the subbie must
 * tick EVERY statement in config/declaration.ts before the button activates (no partial
 * confirmation). On confirm it POSTs to /api/return-declaration, which persists the
 * declaration with a server-stamped timestamp (evidence), then calls `onConfirmed` —
 * that is the seam the real submit step hooks into, so a declaration is always recorded
 * before anything is submitted.
 *
 * This is a flat gate for every user: no risk-scoring, no conditional logic (Aaron's
 * requirement). It mirrors components/cis-documents/CisUploadForm.tsx — react-hook-form
 * + zod + shadcn Form/Checkbox/Button — so it stays in the existing design language.
 */

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldContent, FieldError, FieldGroup } from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Spinner } from "@/components/ui/spinner";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_STATEMENTS,
} from "@/config/declaration";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { cn } from "@/lib/utils";

// One required checkbox per statement. `.refine(v === true)` enforces an explicit tick
// while keeping the inferred value type `boolean` (so unticked defaults to `false`).
// The keys must stay in lock-step with config/declaration.ts DECLARATION_STATEMENTS —
// TypeScript flags the drift below (the render map and `allTicked` index these keys).
const mustTick = z.boolean().refine((v) => v === true, {
  message: "Please tick to confirm.",
});
const declarationSchema = z.object({
  accurate: mustTick,
  personally_responsible: mustTick,
  checked_income_expenses: mustTick,
  nothing_omitted: mustTick,
});

type DeclarationValues = z.infer<typeof declarationSchema>;

const emptyValues = Object.fromEntries(
  DECLARATION_STATEMENT_IDS.map((id) => [id, false]),
) as DeclarationValues;

export function DeclarationGate({
  onConfirmed,
  revisionId,
  expectedFigureDigest,
  onInvalidated,
  ownership,
  product,
  source,
  heading = "Before you submit",
  intro = "Please confirm each of these. All four are required.",
  ctaLabel = "Confirm and submit",
  framed = true,
}: {
  /** Fired with the saved declaration id once persisted — the submit-step seam. */
  onConfirmed?: (
    declarationId: string,
    evidence?: { id: string; figureDigest: string },
  ) => void;
  revisionId?: string;
  expectedFigureDigest?: string;
  onInvalidated?: () => void;
  /**
   * How this mounter proves it may declare on this case — a signed-in
   * customer's `{ kind: "session", leadId }`, or the upload link holder's
   * `{ kind: "token", token }`.
   *
   * ⛔ REQUIRED, AND THAT IS THE WHOLE POINT. It replaced an optional `leadId`
   * on 16 Sep 2026, when `POST /api/return-declaration` stopped trusting a
   * body-supplied lead. An OPTIONAL proof would let a future mounter omit it and
   * fall silently back to the unauthenticated write this change exists to close,
   * so a missing proof has to be a compile error rather than a runtime default.
   * It is also what stops the mistake this branch found: `CisUploadForm` mounted
   * the gate with no lead id at all, recording an attestation attached to no
   * case whatsoever.
   *
   * ⛔ IT IS A CLAIM, NEVER A CREDENTIAL. The route re-derives the lead from
   * whichever member arrives, so nothing sent from here decides which case a
   * declaration lands against.
   */
  ownership: CaseOwnership;
  product?: string;
  source?: string;
  /**
   * Framing copy only — overridable so an interim placement (e.g. the First-20
   * calculator flow) can avoid implying an in-app HMRC submission. Defaults keep
   * the original standalone wording. The four statements and the gate are fixed.
   */
  heading?: string;
  intro?: string;
  ctaLabel?: string;
  /**
   * Whether the gate draws its own card chrome (border + rounded surface + shadow).
   * Default `true` suits standalone placement (e.g. the CIS upload page, where each
   * step is its own card). Pass `false` when mounting inside an existing card — such
   * as the calculator flow's outer <Card> — to avoid a doubled, nested outline.
   */
  framed?: boolean;
}) {
  const form = useForm<DeclarationValues>({
    resolver: zodResolver(declarationSchema),
    defaultValues: emptyValues,
  });
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  // Enable Submit only when every statement is ticked — no partial confirmation.
  const values = form.watch();
  const allTicked = DECLARATION_STATEMENT_IDS.every(
    (id) => values[id] === true,
  );

  async function onSubmit(vals: DeclarationValues) {
    setServerError(null);

    let result: {
      ok: boolean;
      id?: string;
      error?: string;
      figureDigest?: string;
    };
    try {
      const res = await fetch("/api/return-declaration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The PROOF, not a lead id. The route resolves the case from it
        // server-side, so nothing sent from here names which case is declared.
        body: JSON.stringify({
          confirmations: vals,
          ownership,
          product,
          source,
          ...(revisionId ? { revisionId, expectedFigureDigest } : {}),
        }),
      });
      result = await res.json();
    } catch {
      result = { ok: false, error: "Network error. Please try again." };
    }

    if (!result.ok || !result.id) {
      if (result.error === "figure_changed") {
        form.reset(emptyValues);
        setServerError(
          "Your figures have changed. Review them and confirm each statement again.",
        );
        onInvalidated?.();
      } else
        setServerError(
          result.error ?? "Something went wrong. Please try again.",
        );
      return;
    }

    if (onConfirmed) {
      if (revisionId) {
        if (
          !result.figureDigest ||
          result.figureDigest !== expectedFigureDigest
        ) {
          form.reset(emptyValues);
          setServerError(
            "Your figures have changed. Review them and confirm each statement again.",
          );
          onInvalidated?.();
          return;
        }
        onConfirmed(result.id, {
          id: result.id,
          figureDigest: result.figureDigest,
        });
      } else onConfirmed(result.id);
    } else {
      // No submit step wired in yet — show a local confirmation so the gate is
      // renderable/verifiable on its own.
      setConfirmed(true);
    }
  }

  if (confirmed) {
    return (
      <div
        className={cn(
          "text-center",
          framed
            ? "border-border bg-card rounded-3xl border p-8 shadow-sm shadow-black/5"
            : "p-1",
        )}
      >
        {/* Decorative brandmark — aria-hidden, since "Declaration recorded" follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Declaration recorded</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Thanks. Your confirmation is saved. This is where your return would be
          submitted.
        </p>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn(
          framed
            ? "border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8"
            : "p-1",
        )}
      >
        <h2 className="text-xl font-bold">{heading}</h2>
        <p className="text-muted-foreground mt-1 text-sm">{intro}</p>

        <FieldGroup className="mt-5 gap-4">
          {DECLARATION_STATEMENTS.map((statement) => (
            <FormField
              key={statement.id}
              control={form.control}
              name={statement.id}
              render={({ field }) => (
                // `orientation="horizontal"` with a FieldContent child gives the
                // start-aligned checkbox row the old hand-rolled `flex items-start
                // gap-3` produced, including the checkbox's optical nudge — so the
                // `mt-0.5` magic number goes.
                <FormItem orientation="horizontal">
                  <FormControl>
                    <Checkbox
                      // Keep the submitted confirmations visible and fixed
                      // while the server records the evidence.
                      disabled={form.formState.isSubmitting}
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  </FormControl>
                  <FieldContent>
                    <FormLabel className="font-normal leading-snug">
                      {statement.text}
                    </FormLabel>
                    <FormMessage />
                  </FieldContent>
                </FormItem>
              )}
            />
          ))}
        </FieldGroup>

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        {/* The old className carried `px-6`, which the `cta` size does not. On a
            full-width button with a centred label the padding never reaches the text,
            so it is dropped rather than preserved — matching the call sites PR 1
            already converted. */}
        <Button
          type="submit"
          size="lg"
          disabled={form.formState.isSubmitting || !allTicked}
          className="w-full mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Submitting…
            </>
          ) : (
            ctaLabel
          )}
        </Button>
      </form>
    </Form>
  );
}
