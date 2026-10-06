"use client";

/** Owner assignment for the lead detail page. */

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const UNASSIGNED = "unassigned";

export interface OwnerOption {
  id: string;
  name: string;
}

type State = { kind: "idle" | "saving" | "error"; message?: string };

export function LeadWorkflowCard({
  leadId,
  assignedTo,
  owners,
}: {
  leadId: string;
  assignedTo: string | null;
  owners: OwnerOption[];
}) {
  const router = useRouter();
  const [localOwner, setLocalOwner] = useState(assignedTo ?? UNASSIGNED);
  const [state, setState] = useState<State>({ kind: "idle" });
  const ownerOptions = useMemo(
    () => [
      { value: UNASSIGNED, label: "Unassigned" },
      ...owners.map((owner) => ({ value: owner.id, label: owner.name })),
    ],
    [owners],
  );
  const saving = state.kind === "saving";

  async function onOwnerChange(next: string | null) {
    const value = next ?? UNASSIGNED;
    const previous = localOwner;
    setLocalOwner(value);
    setState({ kind: "saving" });
    try {
      const response = await fetch(`/api/admin/leads/${leadId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assignedTo: value === UNASSIGNED ? null : value,
        }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? "Could not save owner.");
      }
      setState({ kind: "idle" });
      router.refresh();
    } catch (error) {
      setLocalOwner(previous);
      setState({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Could not save owner.",
      });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Assignment
          {saving && (
            <span className="text-xs font-normal text-muted-foreground">
              Saving…
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="lead-owner">Owner</Label>
          <Select
            value={localOwner}
            items={ownerOptions}
            onValueChange={(value) => void onOwnerChange(value)}
          >
            <SelectTrigger id="lead-owner" className="w-full" disabled={saving}>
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
        {state.kind === "error" && (
          <p className="text-sm text-destructive" role="alert">
            {state.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
