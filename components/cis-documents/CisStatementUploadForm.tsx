"use client";

/**
 * CIS statement upload (client island) — the calculator's step after lead capture,
 * Rich's page 4: "they need load CIS statements for April 25 to April 26".
 *
 * FILES ONLY. Mirrors components/bank-statements/StatementUploadForm.tsx but is
 * deliberately the simpler thing: no account label, no period pickers (the year is
 * fixed and stated), and — the part that matters — none of the UTR / NI / date of
 * birth / address fields that components/cis-documents/CisUploadForm.tsx collects.
 * That form is the identity-bearing submission behind the tokenised link and stays
 * exactly as it is; this one collects documents from a subbie who is mid-journey and
 * has not yet seen their refund figure.
 *
 * It also mounts NO DeclarationGate. The four declaration statements are about the
 * return being prepared, not about handing over a statement, and they are already
 * recorded in two flows.
 *
 * The client guards are a courtesy; the route and store re-validate and are
 * authoritative — including the session↔lead binding, which is never checked here.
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
import { Spinner } from "@/components/ui/spinner";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
  STATEMENT_PERIOD_LABEL,
} from "@/config/uploads";
import { useSelectedFiles } from "@/lib/uploads/use-selected-files";

// Consent is the only text-ish field, so the schema is one required boolean. The
// server re-validates and is authoritative.
const uploadSchema = z.object({
  consent: z.boolean().refine((v) => v === true, {
    message: "Please tick the box so we can store and check your statements.",
  }),
});

type UploadValues = z.infer<typeof uploadSchema>;

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

/**
 * How this files-only CIS upload proves it belongs to its lead.
 *
 * A DISCRIMINATED UNION, mirroring StatementUploadForm's `ownership` prop field for
 * field — so a call site cannot supply half of one proof, and the ENDPOINT is derived
 * from the same value rather than passed beside it.
 *
 * ⚠️ The token door was added 10 Sep 2026, when `/upload/[token]` stopped leading with
 * the identity-bearing form: a subbie sent there straight after capture has no calculator
 * session, and identity now waits until prepare-return.
 */
export type CisStatementOwnership =
  | { kind: "session"; leadId: string; sessionId: string }
  | { kind: "token"; token: string };

export function CisStatementUploadForm({
  ownership,
  onDone,
  onSkip,
  doneHref,
}: {
  ownership: CisStatementOwnership;
  /**
   * Advance to the next step (the bank-statement upload) once the statements
   * are sent. Called DIRECTLY on success — advancing is the confirmation, so
   * there is no "Statements received" screen in between (James, 11 Sep 2026).
   *
   * ⛔ OPTIONAL, AND OMITTING IT IS THE ONLY CORRECT CALL FROM A SERVER
   * COMPONENT. `app/upload/[token]/page.tsx` is a Server Component, and
   * passing ANY function across that boundary — a no-op arrow included —
   * throws "Event handlers cannot be passed to Client Component props" at
   * render time, which reaches the browser as the masked React error #441 and
   * a 500. It type-checks, and jsdom tests render this component directly
   * rather than through an RSC boundary, so neither tsc nor the suite can see
   * it. Omit the prop; never stub it.
   */
  onDone?: () => void;
  /**
   * Skip path — the link stays live, so this is not a dead end. Optional for
   * the same RSC reason as `onDone`; where it is absent there is nothing to
   * skip PAST (on the tokenised page the way onward is the page's own
   * control, not a skip inside this form), so the control is not rendered at
   * all rather than rendered inert.
   */
  onSkip?: () => void;
  /**
   * Where to go when the statements land, for a host that cannot pass a
   * function.
   *
   * ⛔ A STRING, NEVER A CALLBACK, and that is a hard constraint rather than a
   * style choice: the stepped CIS page is a Server Component, and any function
   * crossing that boundary throws at render as the masked React error #441 —
   * which type-checks, and which the jsdom tests cannot see because they
   * render this form directly rather than across an RSC boundary.
   *
   * A DOCUMENT navigation, never a soft one: `/upload` paths are credentials,
   * and a soft navigation carries a resident fbevents.js onto the destination.
   *
   * ⛔ DELIBERATELY NOT THE SAME PROP AS `StatementUploadForm.nextHref`, though
   * both carry a token path and both exist because a Server Component cannot pass
   * a function. This one NAVIGATES on success and suppresses the "Statements
   * received" panel entirely, because that extra screen was the reported defect:
   * where there is a next step, arriving at it already says the statements landed.
   * The bank form's prop does the opposite on purpose, keeping its panel and
   * rendering the link inside it, because "Add another account" is a real and
   * common next action there. Do not unify them.
   */
  doneHref?: string;
}) {
  const form = useForm<UploadValues>({
    // FormErrorSummary owns focus on a failed submit; RHF's default would move focus
    // to the first invalid field at the same moment and race it.
    shouldFocusError: false,
    resolver: zodResolver(uploadSchema),
    defaultValues: { consent: false },
  });
  // Shared with the bank form and the tokenised CIS form, so "add in batches",
  // "remove one", "remove all" and the cap cannot drift between them.
  const selected = useSelectedFiles(MAX_STATEMENT_FILES);
  const files = selected.files;
  const [serverError, setServerError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const consentGiven = form.watch("consent");

  async function onSubmit(values: UploadValues) {
    setServerError(null);

    // The one place an empty selection IS an error — see the hook's `validate`.
    if (selected.validate()) return;

    const body = new FormData();
    // One switch decides BOTH the proof and the door, so a payload for one can never be
    // posted at another's. Exhaustive on purpose: a third ownership kind added without
    // its endpoint is a compile error, not a silently misrouted upload.
    let endpoint: string;
    switch (ownership.kind) {
      case "session":
        body.set("leadId", ownership.leadId);
        body.set("sessionId", ownership.sessionId);
        endpoint = "/api/cis-documents/statements";
        break;
      case "token":
        // NO LEAD ID RIDES ALONG. The token resolves to one server-side, which is what
        // keeps this door from becoming a case-enumeration door.
        body.set("token", ownership.token);
        endpoint = "/api/cis-documents/statements-by-token";
        break;
    }
    body.set("consent", values.consent ? "true" : "false");
    for (const file of files) body.append("files", file);

    let result: { ok: boolean; error?: string };
    try {
      // No Content-Type header — the browser sets the multipart boundary itself.
      const res = await fetch(endpoint, {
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
    // ADVANCING IS THE CONFIRMATION (James, 11 Sep 2026): where there is a next
    // step, moving to it already tells the subbie the statements arrived, so a
    // separate "Statements received" screen is a click that says nothing new.
    // The stepped journey gave this step a next step (16 Sep 2026), which is
    // what `doneHref` carries.
    if (onDone) {
      onDone();
      return;
    }
    if (doneHref) {
      window.location.assign(doneHref);
      return;
    }
    // Only where there is genuinely nowhere to go: the flag-off index page,
    // whose way onward is its own control. Then this panel is the only
    // acknowledgement the subbie ever gets, so it still renders.
    setSent(true);
  }

  if (sent) {
    return (
      <div className="p-2 text-center">
        {/* Decorative brandmark — aria-hidden, since the heading follows. */}
        <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
          <Check aria-hidden className="size-5" strokeWidth={3} />
        </span>
        <h2 className="mt-4 text-xl font-bold">Statements received</h2>
        {/* Copy is written for the ONE surface this panel still renders on: the
            tokenised CIS page. The bank upload used to sit directly below it
            there; since 14 Sep 2026 it is the next page, reached by the control
            beneath this panel. */}
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          They&apos;re with us securely. Next we&apos;ll ask for your bank
          statements.
        </p>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="p-1">
        <FormErrorSummary className="mb-4" />

        <h2 className="text-2xl font-bold">Send us your CIS statements</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          These are the monthly payment and deduction statements your contractor
          gives you: they show what you were paid and how much CIS came off. We
          need the ones covering {STATEMENT_PERIOD_LABEL}.
        </p>

        <FormItem className="mt-4">
          <FormLabel>
            Statements{" "}
            <span className="text-muted-foreground font-normal">
              (PDF only: up to {MAX_STATEMENT_FILES} files,{" "}
              {MAX_STATEMENT_FILE_MB}MB each)
            </span>
          </FormLabel>
          <p
            id="cis-statement-upload-hint"
            className="text-muted-foreground -mt-1 text-xs leading-relaxed"
          >
            Usually one a month, so twelve for the year, but send whatever you
            have. You can add them in batches; they build up in the list below.
          </p>
          <FormControl>
            <FileDropzone
              multiple
              accept={ACCEPT}
              prompt="Add your CIS statements"
              disabled={selected.atLimit}
              aria-describedby="cis-statement-upload-hint"
              onFiles={selected.add}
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

          <SelectedFiles
            files={files}
            maxFiles={MAX_STATEMENT_FILES}
            onRemove={selected.remove}
            onClear={selected.clear}
          />
        </FormItem>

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
                  I agree to Quibo securely storing these statements to check my
                  refund.
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />

        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <div className="mt-5 flex flex-col gap-2">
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
            ) : (
              "Send my statements"
            )}
          </Button>
          {/* Only where there IS somewhere to skip to. On the tokenised page
              the way onward is the page's own continue control, not a skip
              inside this form, so a skip control here would move nothing —
              and rendering it inert is worse than not rendering it. */}
          {onSkip ? (
            <Button
              type="button"
              variant="subtle-link"
              className="w-full"
              onClick={onSkip}
            >
              I&apos;ll do this later
            </Button>
          ) : null}
        </div>
      </form>
    </Form>
  );
}
