"use client";

/**
 * Invite-an-admin form. POSTs to /api/admin/invite and refreshes the page on
 * success so the new/promoted admin shows in the list.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type State = { kind: "idle" | "sending" | "ok" | "error"; message?: string };

export function InviteAdminForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: "sending" });
    const res = await fetch("/api/admin/invite", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim() }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: string;
      error?: string;
    } | null;

    if (res.ok && data?.ok) {
      setState({
        kind: "ok",
        message:
          data.status === "promoted"
            ? "Existing user promoted to admin."
            : "Invite sent.",
      });
      setEmail("");
      router.refresh();
    } else {
      setState({ kind: "error", message: data?.error ?? "Could not invite." });
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3 sm:flex-row sm:items-end"
    >
      <div className="flex-1 space-y-2">
        <Label htmlFor="invite-email">Invite an admin</Label>
        <Input
          id="invite-email"
          type="email"
          required
          placeholder="teammate@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={state.kind === "sending"}
        />
      </div>
      <Button
        type="submit"
        disabled={state.kind === "sending" || email.trim().length === 0}
      >
        {state.kind === "sending" ? "Sending…" : "Send invite"}
      </Button>
      {state.message ? (
        <p
          className={
            state.kind === "error"
              ? "text-sm text-destructive"
              : "text-sm text-muted-foreground"
          }
          role={state.kind === "error" ? "alert" : "status"}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
