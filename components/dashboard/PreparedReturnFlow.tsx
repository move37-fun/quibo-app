"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { PrepareReturnForm } from "@/components/file-help/PrepareReturnForm";
import type { TaxRegion } from "@/config/tax-rates";
import type { PreparePane } from "@/lib/calculator/steps";
import type { FilingFigures } from "@/lib/filing/sa103s-return";

/**
 * The dashboard's door into the prepared return — declaration gate, then the
 * SA100 form, for a case whose figure the customer has already authorised.
 *
 * The calculator no longer has an equivalent screen: it does not render
 * `PrepareReturnForm` at all, so this is the ONLY place that form is mounted. It always
 * needed to stand on its own rather than reuse a calculator step, because a subbie who
 * uploaded documents did not necessarily come through the calculator at all: imported
 * leads never see its upload step, which is why quibo-live shows 47 CIS documents against
 * 0 bank statements.
 *
 * ⚠️ THE DECLARATION GATE IS THE ONLY WAY IN, and that is load-bearing rather
 * than presentational. PrepareReturnForm hard-codes all four declaration
 * confirmations to `true` on the strength of being reachable only through
 * `DeclarationGate`'s `onConfirmed` — and the route cannot catch a breach,
 * because it re-validates the declaration's version and completeness, which a
 * hard-coded `true` satisfies perfectly. Rendering the form before `confirmed`
 * would produce a signed-looking return whose declaration nobody made. Same
 * invariant `clampStep` protects on the calculator side (.claude/rules/calculator.md).
 */
export function PreparedReturnFlow({
  leadId,
  figures,
  taxYear,
  region,
  businessDescription,
}: {
  /** The case being filed. Verified server-side against this session's own cases. */
  leadId: string;
  /**
   * The AUTHORISED figures, for display only. The route re-reads them from the
   * snapshot server-side (see `ownership` below), so what is posted here
   * cannot change what is printed.
   */
  figures: FilingFigures;
  taxYear: string;
  region: TaxRegion;
  businessDescription: string;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  // Panes are local state here, not URL-mirrored as they are in the calculator.
  // This page is reached directly rather than as a step in a longer journey, so
  // there is no step token for a pane to hang off; the form's own beforeunload
  // guard still covers a half-typed SA100.
  const [pane, setPane] = useState<PreparePane | null>(null);

  if (!confirmed) {
    return (
      <DeclarationGate
        heading="Before we prepare your return"
        intro="Please confirm each of these. All four are required before we prepare your return."
        ctaLabel="Confirm and continue"
        // The signed-in proof. The route re-derives this lead against the
        // session's own verified address before it writes anything.
        ownership={{ kind: "session", leadId }}
        source="dashboard"
        onConfirmed={() => setConfirmed(true)}
      />
    );
  }

  return (
    <PrepareReturnForm
      figures={figures}
      // What makes this route's box 20 evidence-backed rather than self-reported.
      ownership={{ kind: "session", leadId }}
      taxYear={taxYear}
      region={region}
      businessDescription={businessDescription}
      pane={pane}
      onPane={setPane}
      onBack={() =>
        router.push(`/dashboard?case=${encodeURIComponent(leadId)}`)
      }
    />
  );
}
