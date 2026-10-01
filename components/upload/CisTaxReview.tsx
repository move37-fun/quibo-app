"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { CurrencyInput } from "@/components/dashboard/CurrencyInput";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatPence } from "@/lib/expense-form/copy";
import { parseAmountToPence } from "@/lib/statement-parse/money";

type Draft = {
  status: "not_required" | "waiting" | "ready" | "unavailable";
  grossPence: number;
  deductedPence: number;
  materialsPence: number;
  reconciledFiles: number;
  failedFiles: number;
  confirmed: boolean;
  claimMaterials: boolean;
};

/** The pound sign is rendered beside the input by CurrencyInput. */
const poundsText = (pence: number) => formatPence(pence).slice(1);

export function CisTaxReview({ token }: { token: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gross, setGross] = useState("");
  const [deducted, setDeducted] = useState("");
  const [materials, setMaterials] = useState("");
  const [claimMaterials, setClaimMaterials] = useState(false);
  const [saved, setSaved] = useState(false);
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
          body: JSON.stringify({ token, action: "draft" }),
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
  }, [token]);

  if (!draft || draft.status === "not_required") return null;
  if (draft.status === "waiting") {
    return (
      <p
        className="border-border bg-card rounded-xl border p-5 text-sm"
        role="status"
      >
        We’re checking your CIS statements. Your tax figures will appear here
        when every statement has been checked.
      </p>
    );
  }
  if (draft.status === "unavailable") {
    return (
      <p
        className="border-border bg-card rounded-xl border p-5 text-sm"
        role="status"
      >
        We can’t load the CIS figures right now. Please refresh in a moment.
      </p>
    );
  }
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
  const submit = async () => {
    if (!validFigures) return;
    setError(null);
    const response = await fetch("/api/upload/cis-review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token,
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
    router.refresh();
  };
  return (
    <section
      className="border-border bg-card rounded-xl border p-5"
      aria-label="Review CIS tax figures"
    >
      <h2 className="text-lg font-semibold">Review your CIS figures</h2>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        {draft.reconciledFiles === 0
          ? "We could not read figures from your CIS statements. Enter the totals from them below, then confirm them before they are used in your return."
          : `We found figures in ${draft.reconciledFiles} checked CIS ${draft.reconciledFiles === 1 ? "statement" : "statements"}. Check and correct them before they are used in your tax return. Add any other business income not shown here to your turnover declaration.`}
      </p>
      {draft.failedFiles > 0 && (
        <p className="mt-2 text-sm">
          {draft.failedFiles} statement
          {draft.failedFiles === 1 ? " is" : "s are"} not included because it
          could not be checked.
        </p>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="text-sm">
          <label htmlFor="cis-gross-pence">Gross income</label>
          <div className="mt-1">
            <CurrencyInput
              id="cis-gross-pence"
              inputMode="decimal"
              value={gross}
              onChange={(event) => setGross(event.target.value)}
            />
          </div>
        </div>
        <div className="text-sm">
          <label htmlFor="cis-deducted-pence">CIS deducted</label>
          <div className="mt-1">
            <CurrencyInput
              id="cis-deducted-pence"
              inputMode="decimal"
              value={deducted}
              onChange={(event) => setDeducted(event.target.value)}
            />
          </div>
        </div>
        <div className="text-sm">
          <label htmlFor="cis-materials-pence">Materials shown</label>
          <div className="mt-1">
            <CurrencyInput
              id="cis-materials-pence"
              inputMode="decimal"
              value={materials}
              onChange={(event) => setMaterials(event.target.value)}
            />
          </div>
        </div>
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
          disabled={saved && claimMaterials}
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
      <p className="text-muted-foreground mt-2 text-xs">
        Materials shown on a CIS statement are not a claim by themselves. They
        reach your return only when you explicitly confirm they were personally
        paid and claimed.
      </p>
      {/* Two sentences, and which one shows depends on whether the tick can
          still be taken back. Telling somebody it is final AFTER it is final
          is no use to them. */}
      {saved && claimMaterials ? (
        <p className="text-muted-foreground mt-1 text-xs" role="status">
          You have confirmed this, so it cannot be unticked. Your figures above
          can still be changed until you authorise.
        </p>
      ) : (
        claimMaterials && (
          <p className="text-muted-foreground mt-1 text-xs">
            Once you confirm below, this tick is final: it can only change if
            you send another CIS statement.
          </p>
        )
      )}
      {!saved ? (
        <Button
          className="mt-4"
          disabled={!validFigures}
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
