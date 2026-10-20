"use client";

/**
 * The per-box clipboard chip, used by the online handover (ReturnReady.tsx).
 *
 * Copies the BARE numeric value — no "£", no thousands separator — so it pastes straight into
 * an HMRC form box. Extracted from HmrcBoxGuide when the online handover needed the same
 * affordance: two implementations would drift on exactly that rule, and a copied "£42,000"
 * is a rejected box rather than a cosmetic difference.
 */

import { Check } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyFigureButton({
  value,
  label,
}: {
  value: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions / insecure context); fail quietly — the
      // figure is still on screen for the subbie to type manually.
    }
  }

  return (
    // A small inline chip, not a full-width action, so it keeps its own dimensions rather than
    // taking the `cta` size — the pill shape is the brand's, the scale is local to the row.
    <Button
      type="button"
      variant="outline"
      onClick={onCopy}
      aria-label={label ? `${copied ? "Copied" : "Copy"} ${label}` : undefined}
      className="h-auto self-start rounded-full px-4 py-1.5 text-xs font-semibold"
    >
      {/* The icon is aria-hidden so the accessible name stays plain "Copied" — the tick
          glyph it replaced was announced as "check mark" after the word. */}
      {copied ? (
        <>
          <Check aria-hidden strokeWidth={3} />
          Copied
        </>
      ) : (
        "Copy figure"
      )}
    </Button>
  );
}
