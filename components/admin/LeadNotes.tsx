"use client";

/**
 * Composer for adding a staff note to the lead's Activity timeline.
 *
 * Notes are append-only. This component adds entries while the server-rendered
 * Activity feed displays their history alongside other lead events.
 *
 * Props are structurally compatible with lib/admin/lead-workflow.ts `LeadNote`, but
 * declared locally on purpose: that module is `server-only`, and the ChatThread
 * precedent is for the page to hand a client component a plain serialisable shape.
 */

import { MessageSquarePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type State = { kind: "idle" | "saving" | "error"; message?: string };

export function LeadNotes({
  leadId,
  maxLength,
}: {
  leadId: string;
  /** Server-side cap (lib/admin/lead-workflow.ts MAX_NOTE_LENGTH), threaded in. */
  maxLength: number;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  const saving = state.kind === "saving";
  const text = body.trim();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!text) return;
    setState({ kind: "saving" });

    const res = await fetch(`/api/admin/leads/${leadId}/notes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: text }),
    });

    if (res.ok) {
      setBody("");
      setState({ kind: "idle" });
      // Server component re-renders with the new note — no local list to keep.
      router.refresh();
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    setState({ kind: "error", message: data?.error ?? "Could not save note." });
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="space-y-2">
        <Label htmlFor="lead-note">Add a note</Label>
        <Textarea
          id="lead-note"
          rows={3}
          maxLength={maxLength}
          placeholder="What happened? e.g. Called, sending CIS statements tonight."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          disabled={saving}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={saving || !text}>
            <MessageSquarePlus />
            {saving ? "Saving…" : "Add note"}
          </Button>
          {state.kind === "error" ? (
            <p className="text-sm text-destructive" role="alert">
              {state.message}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}
