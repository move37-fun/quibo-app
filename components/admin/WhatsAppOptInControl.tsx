"use client";

/**
 * The WhatsApp permission field on /admin/leads/[id]: the badge, plus the one action that
 * makes sense from the state it is in.
 *
 * WHY IT EXISTS. Until STOP handling shipped, `leads.whatsapp_opt_in` could only be
 * changed by direct SQL, so an operator who was told over the phone "stop WhatsApping me"
 * — or the opposite, "actually, do" — had no supported action at all. The customer can now
 * change it themselves by replying STOP or START; this is the staff-side door to the same
 * two states.
 *
 * THREE STATES IN, TWO ACTIONS OUT. `null` means "never asked", which is a fact about the
 * past and cannot be chosen: the control offers only "Record opt-out" and "Restore
 * opt-in", and the route rejects anything but a boolean. So a never-asked lead can be
 * moved to declined, but nothing can move any lead back to never-asked.
 *
 * Opting someone OUT is a one-click action; opting them back IN asks for confirmation,
 * because that direction re-opens messaging to a person on record as having refused it,
 * and should never happen by a stray click on the row.
 */

import { MessageCircleOff, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type State =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; message: string };

/**
 * Three-state badge, moved here from the lead page when this control replaced the
 * read-only version. Deliberately NOT `YesNo`, which renders null as "No" — the
 * distinction between "never asked" and "declined" is the entire point of the column,
 * and collapsing it would tell an operator that 33 legacy leads refused us.
 *
 * "Never asked" holds for BOTH populations behind a null: pre-bump web leads were never
 * asked about WhatsApp specifically (their consent predates the wording naming it), and
 * imported leads were never shown WEB_CONSENT_STATEMENT at all — they agreed to a Meta
 * lead-ads form's own wording instead. Neither is "one tick away from agreeing", and an
 * operator acts on both identically (no permission on record ⇒ the send guard allows),
 * so one honest label covers both rather than threading `consent_method` /
 * `import_batch_id` in here to split them.
 */
function badgeFor(value: boolean | null) {
  if (value === null) return <Badge variant="outline">Never asked</Badge>;
  return (
    <Badge variant={value ? "default" : "destructive"}>
      {value ? "Opted in" : "Declined"}
    </Badge>
  );
}

export function WhatsAppOptInControl({
  leadId,
  value,
}: {
  leadId: string;
  /** The lead's current whatsapp_opt_in, straight from the row. */
  value: boolean | null;
}) {
  const router = useRouter();
  const [state, setState] = React.useState<State>({ kind: "idle" });

  async function set(optIn: boolean) {
    // Restoring permission re-opens messaging to someone on record as refusing it, so it
    // is confirmed. Withdrawing it is not — the safe direction should stay one click.
    if (
      optIn &&
      !window.confirm(
        "Restore WhatsApp messaging for this lead? Only do this if they have asked you to.",
      )
    ) {
      return;
    }

    setState({ kind: "pending" });
    try {
      const response = await fetch(
        `/api/admin/leads/${leadId}/whatsapp-opt-in`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ optIn }),
        },
      );
      if (!response.ok) {
        setState({ kind: "error", message: "Could not save that — retry" });
        return;
      }
      setState({ kind: "idle" });
      // Re-read the row rather than tracking the value locally, so the badge and the
      // lead's audit trail card update from the same source.
      router.refresh();
    } catch {
      setState({ kind: "error", message: "Could not save that — retry" });
    }
  }

  const pending = state.kind === "pending";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {badgeFor(value)}
        {value === false ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => set(true)}
          >
            <RotateCcw className="size-3.5" />
            Restore opt-in
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => set(false)}
          >
            <MessageCircleOff className="size-3.5" />
            Record opt-out
          </Button>
        )}
      </div>
      {state.kind === "error" ? (
        <p className="text-destructive text-xs">{state.message}</p>
      ) : null}
    </div>
  );
}
