"use client";

/**
 * A lead's workflow timeline: human notes and system status-change entries,
 * newest first, plus a composer that appends a note.
 *
 * Notes are append-only — there is deliberately no edit or delete, so the trail
 * can't be quietly rewritten. `status_change` entries render muted and without a
 * composer-style bubble so a human note never reads like a system statement.
 *
 * Props are structurally compatible with lib/admin/lead-workflow.ts `LeadNote`, but
 * declared locally on purpose: that module is `server-only`, and the ChatThread
 * precedent is for the page to hand a client component a plain serialisable shape.
 */

import { ArrowRight, MessageSquarePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface TimelineNote {
  id: string;
  kind: "note" | "status_change";
  body: string;
  createdAt: string | null;
  authorName: string | null;
}

// Pinned timezone, like lib/admin/format-cell.tsx: this renders on the server too,
// so an unpinned formatter hydrates with mismatched text. UK product → London.
const dtFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function when(iso: string | null): string {
  return iso ? dtFmt.format(new Date(iso)) : "—";
}

type State = { kind: "idle" | "saving" | "error"; message?: string };

export function LeadNotes({
  leadId,
  notes,
  maxLength,
}: {
  leadId: string;
  notes: TimelineNote[];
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
          placeholder="What happened? e.g. Called — sending CIS statements tonight."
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

      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No notes yet. Status changes will also appear here.
        </p>
      ) : (
        <ol className="space-y-3">
          {notes.map((n) =>
            n.kind === "status_change" ? (
              <li
                key={n.id}
                className="flex items-center gap-2 text-xs text-muted-foreground"
              >
                <ArrowRight className="size-3.5 shrink-0" />
                <span>{n.body}</span>
                <span className="ml-auto shrink-0">
                  {n.authorName ?? "—"} · {when(n.createdAt)}
                </span>
              </li>
            ) : (
              <li
                key={n.id}
                className="rounded-md border border-border p-3 text-sm"
              >
                {/* Preserve the admin's line breaks — notes are typed prose. */}
                <p className="whitespace-pre-wrap">{n.body}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {n.authorName ?? "—"} · {when(n.createdAt)}
                </p>
              </li>
            ),
          )}
        </ol>
      )}
    </div>
  );
}
