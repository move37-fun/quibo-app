"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { CurrencyInput } from "@/components/dashboard/CurrencyInput";
import {
  type FormIssue,
  FormValidationField,
  useFormValidation,
} from "@/components/dashboard/QuestionsFormNavigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatPence } from "@/lib/expense-form/copy";
import { caseRequestBody } from "@/lib/journey/case-navigation";
import { parseAmountToPence } from "@/lib/statement-parse/money";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

type Draft = {
  status: "not_required" | "waiting" | "ready" | "unavailable";
  grossPence: number;
  deductedPence: number;
  materialsPence: number;
  reconciledFiles: number;
  failedFiles: number;
  outOfYearFiles: number;
  confirmed: boolean;
  claimMaterials: boolean;
};

/** The pound sign is rendered beside the input by CurrencyInput. */
const poundsText = (pence: number) => formatPence(pence).slice(1);

/** One confirmation form for both verified account and private-link cases. */
export function CisTaxReview(
  props:
    | { token: string; ownership?: never }
    | { ownership: CaseOwnership; token?: never },
) {
  const ownership: CaseOwnership = props.ownership ?? {
    kind: "token",
    token: props.token,
  };
  const requestBody = JSON.stringify(caseRequestBody(ownership));
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gross, setGross] = useState("");
  const [deducted, setDeducted] = useState("");
  const [materials, setMaterials] = useState("");
  const [claimMaterials, setClaimMaterials] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedFigures, setSavedFigures] = useState<Pick<
    Draft,
    "grossPence" | "deductedPence" | "materialsPence" | "claimMaterials"
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Declared with the other hooks, above this component's four early returns:
  // a `useId` below them would not run on the `not_required`/`waiting` paths.
  const claimMaterialsId = useId();

  useEffect(() => {
    let aborted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      let body: { draft?: Draft } | null = null;
      try {
        const response = await fetch("/api/upload/cis-review", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...JSON.parse(requestBody), action: "draft" }),
        });
        body = (await response.json().catch(() => null)) as {
          draft?: Draft;
        } | null;
      } catch {
        if (!aborted) timer = setTimeout(load, 5_000);
        return;
      }
      if (aborted) return;
      if (!body?.draft) {
        timer = setTimeout(load, 5_000);
        return;
      }
      setDraft(body.draft);
      if (body.draft.status === "waiting") {
        timer = setTimeout(load, 5_000);
      }
      if (body.draft.status === "ready") {
        setGross(poundsText(body.draft.grossPence));
        setDeducted(poundsText(body.draft.deductedPence));
        setMaterials(poundsText(body.draft.materialsPence));
        setSaved(body.draft.confirmed);
        setSavedFigures(body.draft);
        // ⛔ SEEDED FROM THE SERVER, not left false. Without this the lock
        // below would last until the page was reloaded and no longer: a
        // subbie who came back would find the claim they made silently
        // unticked, which reads as us having dropped it.
        setClaimMaterials(body.draft.claimMaterials);
      }
    };
    void load();
    return () => {
      aborted = true;
      if (timer) clearTimeout(timer);
    };
  }, [requestBody]);

  const grossPence = parseAmountToPence(gross);
  const deductedPence = parseAmountToPence(deducted);
  const materialsPence = parseAmountToPence(materials);
  const validFigures =
    grossPence !== null &&
    grossPence > 0 &&
    deductedPence !== null &&
    deductedPence >= 0 &&
    deductedPence <= grossPence &&
    materialsPence !== null &&
    materialsPence >= 0;
  const changed =
    savedFigures !== null &&
    (grossPence !== savedFigures.grossPence ||
      deductedPence !== savedFigures.deductedPence ||
      materialsPence !== savedFigures.materialsPence ||
      claimMaterials !== savedFigures.claimMaterials);
  const validation = useFormValidation(() => {
    if (draft?.status !== "ready") return [];
    const issues: FormIssue[] = [];
    if (grossPence === null || grossPence <= 0)
      issues.push({
        target: "validation-cis-gross",
        message: "Enter gross CIS income greater than £0.",
      });
    if (
      deductedPence === null ||
      deductedPence < 0 ||
      (grossPence !== null && deductedPence > grossPence)
    )
      issues.push({
        target: "validation-cis-deducted",
        message: "Enter CIS deductions between £0 and your gross income.",
      });
    if (materialsPence === null || materialsPence < 0)
      issues.push({
        target: "validation-cis-materials",
        message: "Enter materials of £0 or more.",
      });
    if (saving)
      issues.push({
        target: "validation-cis-confirm",
        message:
          "Your CIS figures are still saving. Wait before continuing to Form.",
      });
    else if (error)
      issues.push({ target: "validation-cis-confirm", message: error });
    else if (!saved || changed)
      issues.push({
        target: "validation-cis-confirm",
        message: "Confirm your CIS figures before continuing to Form.",
      });
    return issues;
  });

  // CisFiguresSummary owns the waiting and unavailable notices on this page.
  if (draft?.status !== "ready") return null;
  const submit = async () => {
    if (!validFigures || saving) return;
    setError(null);
    setSaving(true);
    try {
      const response = await fetch("/api/upload/cis-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...caseRequestBody(ownership),
          grossPence,
          deductedPence,
          materialsPence,
          claimMaterials,
        }),
      });
      if (!response.ok) {
        setError("We couldn’t save your confirmation. Please try again.");
        return;
      }
      setSaved(true);
      setSavedFigures({
        grossPence,
        deductedPence,
        materialsPence,
        claimMaterials,
      });
      router.refresh();
    } catch {
      setError("We couldn’t save your confirmation. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section aria-label="Review CIS tax figures">
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        {draft.reconciledFiles === 0
          ? draft.outOfYearFiles > 0 && draft.failedFiles === 0
            ? "No checked CIS statements belong to this tax year. Enter any income for this tax year below, then confirm it before it is used in your return."
            : "We could not read figures from your CIS statements. Enter the totals from them below, then confirm them before they are used in your return."
          : `We found figures in ${draft.reconciledFiles} checked CIS ${draft.reconciledFiles === 1 ? "statement" : "statements"}. Check and correct them before they are used in your tax return. Add any other business income not shown here to your turnover declaration.`}
      </p>
      {draft.failedFiles > 0 && (
        <p className="mt-2 text-sm">
          {draft.failedFiles} statement
          {draft.failedFiles === 1 ? " is" : "s are"} not included because it
          could not be checked.
        </p>
      )}
      {draft.outOfYearFiles > 0 && (
        <p className="mt-2 text-sm">
          {draft.outOfYearFiles} checked CIS{" "}
          {draft.outOfYearFiles === 1
            ? "statement belongs"
            : "statements belong"}{" "}
          to another tax year and {draft.outOfYearFiles === 1 ? "is" : "are"}{" "}
          not included in these totals.
        </p>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <FormValidationField id="validation-cis-gross">
          <div className="text-sm">
            <label htmlFor="cis-gross-pence">Gross income</label>
            <div className="mt-1">
              <CurrencyInput
                id="cis-gross-pence"
                inputMode="decimal"
                value={gross}
                aria-invalid={
                  validation?.issues.some(
                    (issue) => issue.target === "validation-cis-gross",
                  ) || undefined
                }
                onChange={(event) => setGross(event.target.value)}
              />
            </div>
          </div>
        </FormValidationField>
        <FormValidationField id="validation-cis-deducted">
          <div className="text-sm">
            <label htmlFor="cis-deducted-pence">CIS deducted</label>
            <div className="mt-1">
              <CurrencyInput
                id="cis-deducted-pence"
                inputMode="decimal"
                value={deducted}
                aria-invalid={
                  validation?.issues.some(
                    (issue) => issue.target === "validation-cis-deducted",
                  ) || undefined
                }
                onChange={(event) => setDeducted(event.target.value)}
              />
            </div>
          </div>
        </FormValidationField>
        <FormValidationField id="validation-cis-materials">
          <div className="text-sm">
            <label htmlFor="cis-materials-pence">CIS Cost of Materials</label>
            <div className="mt-1">
              <CurrencyInput
                id="cis-materials-pence"
                inputMode="decimal"
                value={materials}
                aria-invalid={
                  validation?.issues.some(
                    (issue) => issue.target === "validation-cis-materials",
                  ) || undefined
                }
                onChange={(event) => setMaterials(event.target.value)}
              />
            </div>
          </div>
        </FormValidationField>
      </div>
      {/* htmlFor rather than a wrapping `<label>`: Base UI's Checkbox renders
          a `<button role="checkbox">`, which a wrapping label cannot forward a
          click to. Pairing by id keeps the sentence itself clickable, which
          matters most on the one control that turns CIS materials into a
          claim. */}
      <div className="mt-3 flex items-start gap-2">
        {/* ⛔ LOCKED ONCE CONFIRMED (Gabriel, 22 Sep 2026), and the lock is
            real: there is no untick and no reopen for this one control. The
            figures above stay editable, but the DECLARATION does not, because
            it is a statement the subbie made about what they personally paid
            and we may be asked to stand behind it.

            ⚠️ WHICH MAKES THE WARNING BELOW LOAD-BEARING, not decoration. A
            control that cannot be undone has to say so BEFORE it is used, or
            it is a trap: the same trap the deleted `cis_skipped_at` fell into,
            where one press left a subbie with no way back.

            THE ONE THING THAT UNLOCKS IT is new evidence. A fresh CIS
            statement moves `evidenceVersion`, which makes `confirmed` false
            and clears the stored tick, because the declaration was about the
            figures they saw and those figures have changed. */}
        <Checkbox
          id={claimMaterialsId}
          checked={claimMaterials}
          disabled={saving || (saved && claimMaterials)}
          onCheckedChange={(v) => setClaimMaterials(v === true)}
        />
        <Label
          htmlFor={claimMaterialsId}
          className="items-start font-normal leading-snug"
        >
          I personally paid these materials and want to claim them as an
          expense. I can provide proof if asked.
        </Label>
      </div>
      {/* Once confirmed, the checkbox is locked, so action instructions belong
          only to the state where the customer can still make that choice. */}
      {saved && claimMaterials ? null : (
        <p className="text-muted-foreground mt-2 text-xs">
          Materials shown on a CIS statement are not automatically included as
          an expense. If you paid for them yourself and want to claim them, tick
          the box and select Confirm CIS figures.
        </p>
      )}
      {/* Warn before the declaration becomes final, then describe the saved
          choice and its only reversal path once confirmation succeeds. */}
      {saved && claimMaterials ? (
        <p className="text-muted-foreground mt-1 text-xs" role="status">
          You confirmed that you paid for these materials and want to claim them
          as an expense. This choice cannot be undone unless you send another
          CIS statement.
        </p>
      ) : (
        claimMaterials && (
          <p className="text-muted-foreground mt-1 text-xs">
            Once you confirm below, this tick is final: it can only change if
            you send another CIS statement.
          </p>
        )
      )}
      <FormValidationField id="validation-cis-confirm">
        {!saved || changed || error ? (
          <Button
            className="mt-4"
            disabled={!validFigures || saving}
            onClick={() => void submit()}
          >
            Confirm CIS figures
          </Button>
        ) : (
          <p className="mt-4 text-sm font-medium" role="status">
            CIS figures confirmed. You can still change your answers before
            authorising.
          </p>
        )}
      </FormValidationField>
      {error && (
        <p className="text-destructive mt-2 text-sm" role="alert">
          {error}
        </p>
      )}
      <p className="text-muted-foreground mt-2 text-xs">
        Current checked totals: {formatPence(draft.grossPence)} gross and{" "}
        {formatPence(draft.deductedPence)} deducted.
      </p>
    </section>
  );
}
