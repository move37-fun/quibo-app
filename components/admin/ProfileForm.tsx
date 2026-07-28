"use client";

/**
 * Edit your own display name and avatar. PATCHes /api/admin/profile and refreshes so
 * the sidebar (and every other surface that resolves a name) updates immediately.
 *
 * Both fields are always sent, so clearing an input genuinely clears the column —
 * the route treats an explicit null as "clear" and an absent key as "leave alone",
 * and a controlled empty input means the former.
 *
 * The preview line is the point of the page: it shows what the rest of the dashboard
 * will call you, INCLUDING the fallback when the name is blank, so "why am I still
 * showing as gabriel?" is answered before saving rather than after.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { displayNameFor } from "@/lib/admin/display-name";
import {
  MAX_DISPLAY_NAME_LENGTH,
  normalizeAvatarUrl,
} from "@/lib/admin/profile-fields";

type State = { kind: "idle" | "saving" | "ok" | "error"; message?: string };

export function ProfileForm({
  profileId,
  email,
  initialDisplayName,
  initialAvatarUrl,
}: {
  profileId: string;
  email: string | null;
  initialDisplayName: string | null;
  initialAvatarUrl: string | null;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(initialDisplayName ?? "");
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl ?? "");
  const [state, setState] = useState<State>({ kind: "idle" });

  // Same helper the server uses, so the preview cannot disagree with the result.
  const preview = displayNameFor({
    id: profileId,
    email,
    display_name: displayName,
  });
  // Mirror the server's https rule inline rather than waiting for a round trip.
  const avatarError =
    avatarUrl.trim().length > 0 && !normalizeAvatarUrl(avatarUrl).ok;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: "saving" });

    const res = await fetch("/api/admin/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        display_name: displayName.trim() || null,
        avatar_url: avatarUrl.trim() || null,
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;

    if (res.ok && data?.ok) {
      setState({ kind: "ok", message: "Profile saved." });
      router.refresh();
    } else {
      setState({ kind: "error", message: data?.error ?? "Could not save." });
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="profile-email">Email</Label>
        <Input id="profile-email" value={email ?? "—"} disabled readOnly />
        <p className="text-xs text-muted-foreground">
          Your sign-in address. Changing it isn&apos;t a profile edit — ask
          another admin.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="profile-display-name">Display name</Label>
        <Input
          id="profile-display-name"
          value={displayName}
          maxLength={MAX_DISPLAY_NAME_LENGTH}
          placeholder="e.g. Gabriel Guerin"
          onChange={(e) => setDisplayName(e.target.value)}
          disabled={state.kind === "saving"}
        />
        <p className="text-xs text-muted-foreground">
          Shown as{" "}
          <span className="font-medium text-foreground">{preview}</span> on
          notes, lead owners and the sidebar. Leave blank to fall back to your
          email name.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="profile-avatar-url">Avatar URL</Label>
        <Input
          id="profile-avatar-url"
          type="url"
          value={avatarUrl}
          placeholder="https://example.com/me.jpg"
          onChange={(e) => setAvatarUrl(e.target.value)}
          disabled={state.kind === "saving"}
          aria-invalid={avatarError}
        />
        <p
          className={
            avatarError
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {avatarError
            ? "Must be a full https:// URL."
            : "Optional. Must be an https link to an image — there's no upload."}
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={state.kind === "saving" || avatarError}>
          {state.kind === "saving" ? "Saving…" : "Save profile"}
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
      </div>
    </form>
  );
}
