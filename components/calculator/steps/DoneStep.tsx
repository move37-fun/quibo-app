"use client";

import { Button } from "@/components/ui/button";
import type { Trade } from "@/config/trades";

/**
 * Screen 4 — the confirmation shown once the lead is captured.
 *
 * Presentational only: the container owns every `setStep`, and `lead_captured` has
 * already fired in the capture step by the time this renders. Nothing here may call
 * `track()`.
 *
 * Deliberately NOT built on the registry's `Item`: this is a confirmation panel with a
 * single follow-on action, not a list of them. `Item` earns its place in the box guide,
 * where each row genuinely has a title, a figure, a description and an action.
 */
function DoneStep({
  trade,
  onFileHelp,
}: {
  trade: Trade;
  /** Opt into the (future) guided HMRC self-assessment help step. */
  onFileHelp: () => void;
}) {
  return (
    <div className="text-center">
      <div className="bg-primary text-primary-foreground mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl">
        ✓
      </div>
      <h2 className="mt-4 text-2xl font-bold">You&apos;re on the list</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We&apos;ll be in touch to confirm exactly what you&apos;re owed as a{" "}
        {trade.name}. Keep your CIS statements handy — they speed things up. If
        you don&apos;t hear from us, check your spam folder.
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onFileHelp}
        className="mt-3"
      >
        Help me file my return →
      </Button>
    </div>
  );
}

export { DoneStep };
