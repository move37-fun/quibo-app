"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Customer correction on Documents, before the return is authorised. */
export function RemoveUploadedStatement({
  token,
  ownership,
  fileRef,
  name,
  onRemoved,
}: {
  token?: string;
  ownership?: { kind: "session"; leadId: string };
  fileRef: string;
  name: string;
  onRemoved: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      const response = await fetch("/api/upload/document-files/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          ownership ? { ownership, fileRef } : { token, fileRef },
        ),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !body?.ok) {
        setError(
          body?.error ?? "We could not remove this statement. Try again.",
        );
        return;
      }
      setConfirming(false);
      onRemoved();
    } catch {
      setError("We could not remove this statement. Try again.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="mt-1 space-y-2">
      {confirming ? (
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <p className="text-sm">Remove {name} from this return?</p>
          <p className="text-muted-foreground mt-1 text-xs">
            Its figures will no longer be used. You can upload the correct
            statement here.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={removing}
              onClick={() => void remove()}
            >
              {removing ? "Removing…" : "Remove statement"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={removing}
              onClick={() => {
                setConfirming(false);
                setError(null);
              }}
            >
              Keep statement
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          onClick={() => setConfirming(true)}
        >
          Remove from this return
        </Button>
      )}
      {error && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
