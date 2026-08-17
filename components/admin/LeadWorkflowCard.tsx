"use client";

/**
 * The lead's workflow panel: pipeline status, owner, and the notes timeline. The
 * first write surface on the lead-detail page (everything else there is read-only).
 *
 * Status and owner auto-save on change — a dropdown selection IS the intent, so a
 * separate Save button would only add a step to forget. Each change PATCHes
 * /api/admin/leads/[id], optimistically shows the new value, and reverts it if the
 * request fails (following the write-then-router.refresh() pattern in
 * InviteAdminForm). Status/owner and notes sit in one card because they are one
 * operational concern: what state is this lead in, and why.
 */

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { LeadNotes, type TimelineNote } from "@/components/admin/LeadNotes";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { LEAD_STATUSES } from "@/lib/admin/lead-status";
import { statusStyle } from "@/lib/admin/status";

/** Sentinel for "no owner" — Base UI Select needs a real value per option. */
const UNASSIGNED = "unassigned";

/**
 * Status options, in pipeline order, with the same labels `statusStyle` gives the
 * badges elsewhere in the dashboard.
 *
 * Passed to `Select`'s `items` as well as rendered as options, because Base UI
 * resolves `<SelectValue/>` against `items` and falls back to the raw value: the
 * closed trigger read "docs_requested" where its own option said "Docs requested".
 */
const STATUS_OPTIONS = LEAD_STATUSES.map((status) => ({
  value: status,
  label: statusStyle(status).label,
}));

export interface OwnerOption {
  id: string;
  /** Pre-resolved display name (server-side displayNameFor). */
  name: string;
}

type State = { kind: "idle" | "saving" | "error"; message?: string };

export function LeadWorkflowCard({
  leadId,
  status,
  assignedTo,
  owners,
  notes,
  noteMaxLength,
}: {
  leadId: string;
  status: string | null;
  assignedTo: string | null;
  owners: OwnerOption[];
  notes: TimelineNote[];
  noteMaxLength: number;
}) {
  const router = useRouter();
  // Local mirrors so a pick shows instantly; the server row remains the truth and
  // router.refresh() reconciles them.
  const [localStatus, setLocalStatus] = useState(status ?? "new");
  const [localOwner, setLocalOwner] = useState(assignedTo ?? UNASSIGNED);
  const [state, setState] = useState<State>({ kind: "idle" });

  const saving = state.kind === "saving";

  // Same `items` requirement as STATUS_OPTIONS, and the fault was worse here: an
  // owner option's value is the profile's UUID, so the closed trigger showed that
  // id rather than the person's name. Built from a prop, hence not module scope.
  const ownerOptions = useMemo(
    () => [
      { value: UNASSIGNED, label: "Unassigned" },
      ...owners.map((owner) => ({ value: owner.id, label: owner.name })),
    ],
    [owners],
  );

  async function patch(
    payload: { status: string } | { assignedTo: string | null },
    revert: () => void,
  ) {
    setState({ kind: "saving" });
    const res = await fetch(`/api/admin/leads/${leadId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      setState({ kind: "idle" });
      // Picks up the row's new state and any status-change timeline entry.
      router.refresh();
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    revert();
    setState({ kind: "error", message: data?.error ?? "Could not save." });
  }

  // Base UI hands back `string | null` (null = cleared). Neither Select is
  // clearable, so a null here means "no change" for status; for the owner it is
  // the same thing as picking Unassigned.
  function onStatusChange(next: string | null) {
    if (!next) return;
    const previous = localStatus;
    setLocalStatus(next);
    void patch({ status: next }, () => setLocalStatus(previous));
  }

  function onOwnerChange(next: string | null) {
    const value = next ?? UNASSIGNED;
    const previous = localOwner;
    setLocalOwner(value);
    void patch({ assignedTo: value === UNASSIGNED ? null : value }, () =>
      setLocalOwner(previous),
    );
  }

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Workflow
          {saving ? (
            <span className="text-xs font-normal text-muted-foreground">
              Saving…
            </span>
          ) : null}
          {state.kind === "error" ? (
            <span className="text-xs font-normal text-destructive" role="alert">
              {state.message}
            </span>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="lead-status">Status</Label>
            <Select
              value={localStatus}
              items={STATUS_OPTIONS}
              onValueChange={onStatusChange}
            >
              <SelectTrigger
                id="lead-status"
                className="w-full"
                disabled={saving}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="lead-owner">Owner</Label>
            <Select
              value={localOwner}
              items={ownerOptions}
              onValueChange={onOwnerChange}
            >
              <SelectTrigger
                id="lead-owner"
                className="w-full"
                disabled={saving}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ownerOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <Separator />

        <LeadNotes leadId={leadId} notes={notes} maxLength={noteMaxLength} />
      </CardContent>
    </Card>
  );
}
