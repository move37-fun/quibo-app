"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/lib/expense-form/copy";

type Draft = {
  status: "not_required" | "waiting" | "ready" | "unavailable";
  grossPence: number;
  deductedPence: number;
  materialsPence: number;
  reconciledFiles: number;
  failedFiles: number;
  confirmed: boolean;
};

export function CisTaxReview({ token }: { token: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gross, setGross] = useState("");
  const [deducted, setDeducted] = useState("");
  const [materials, setMaterials] = useState("");
  const [claimMaterials, setClaimMaterials] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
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
        return;
      }
      if (cancelled || !body?.draft) return;
      setDraft(body.draft);
      if (body.draft.status === "ready") {
        setGross(String(body.draft.grossPence));
        setDeducted(String(body.draft.deductedPence));
        setMaterials(String(body.draft.materialsPence));
        setSaved(body.draft.confirmed);
      }
    };
    void load();
    return () => {
      cancelled = true;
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

  const submit = async () => {
    setError(null);
    const response = await fetch("/api/upload/cis-review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token,
        grossPence: Number(gross),
        deductedPence: Number(deducted),
        materialsPence: Number(materials),
        claimMaterials,
      }),
    });
    if (!response.ok) {
      setError("We couldn’t save your confirmation. Please try again.");
      return;
    }
    setSaved(true);
  };

  return (
    <section
      className="border-border bg-card rounded-xl border p-5"
      aria-label="Review CIS tax figures"
    >
      <h2 className="text-lg font-semibold">Review your CIS figures</h2>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        We found figures in {draft.reconciledFiles} checked CIS{" "}
        {draft.reconciledFiles === 1 ? "statement" : "statements"}. Check and
        correct them before they are used in your tax return. Add any other
        business income not shown here to your turnover declaration.
      </p>
      {draft.failedFiles > 0 && (
        <p className="mt-2 text-sm">
          {draft.failedFiles} statement
          {draft.failedFiles === 1 ? " is" : "s are"} not included because it
          could not be checked.
        </p>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-sm">
          Gross income (pence)
          <input
            className="border-input mt-1 w-full rounded-md border p-2"
            inputMode="numeric"
            value={gross}
            onChange={(event) => setGross(event.target.value)}
          />
        </label>
        <label className="text-sm">
          CIS deducted (pence)
          <input
            className="border-input mt-1 w-full rounded-md border p-2"
            inputMode="numeric"
            value={deducted}
            onChange={(event) => setDeducted(event.target.value)}
          />
        </label>
        <label className="text-sm">
          Materials shown (pence)
          <input
            className="border-input mt-1 w-full rounded-md border p-2"
            inputMode="numeric"
            value={materials}
            onChange={(event) => setMaterials(event.target.value)}
          />
        </label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={claimMaterials}
          onChange={(event) => setClaimMaterials(event.target.checked)}
        />{" "}
        I personally paid these materials and want to claim them as an expense.
        I can provide proof if asked.
      </label>
      <p className="text-muted-foreground mt-2 text-xs">
        Materials shown on a CIS statement are not a claim by themselves. They
        reach your return only when you explicitly confirm they were personally
        paid and claimed.
      </p>
      {!saved ? (
        <Button className="mt-4" onClick={() => void submit()}>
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
