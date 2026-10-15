"use client";

import { RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { caseRequestBody } from "@/lib/journey/case-navigation";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Customer correction on Documents, before the return is authorised. */
export function RemoveUploadedStatement({
  token,
  ownership,
  fileRef,
  name,
  onRemoved,
  iconOnly = false,
  onRefresh,
  refreshing = false,
}: {
  token?: string;
  ownership?: CaseOwnership;
  fileRef: string;
  name: string;
  onRemoved: () => void;
  iconOnly?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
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
          ownership
            ? { ...caseRequestBody(ownership), fileRef }
            : { token, fileRef },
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

  const Title = iconOnly ? DialogTitle : "p";
  const Description = iconOnly ? DialogDescription : "p";
  const confirmation = (
    <>
      <Title
        className={iconOnly ? "min-w-0 pr-8 text-sm wrap-anywhere" : "text-sm"}
      >
        Remove {name} from this return?
      </Title>
      <Description className="text-muted-foreground mt-1 text-xs">
        Its figures will no longer be used. You can upload the correct statement
        here.
      </Description>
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
      {error && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
    </>
  );

  if (iconOnly) {
    return (
      <div className="absolute top-0 right-0 flex items-center gap-1">
        {onRefresh && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Check again: ${name}`}
            title="Check again"
            disabled={refreshing || removing}
            onClick={onRefresh}
          >
            <RefreshCw
              aria-hidden="true"
              className={refreshing ? "animate-spin" : undefined}
            />
          </Button>
        )}
        <Dialog
          open={confirming}
          onOpenChange={(open) => {
            if (!removing) {
              setConfirming(open);
              setError(null);
            }
          }}
        >
          <DialogTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="hover:text-destructive"
                aria-label={`Remove ${name} from this return`}
                title="Remove from this return"
                disabled={removing}
              />
            }
          >
            <Trash2 aria-hidden="true" />
          </DialogTrigger>
          <DialogContent showCloseButton={!removing}>
            {confirmation}
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="mt-1 space-y-2">
      {confirming ? (
        <div className="border-border rounded-lg border bg-muted/30 p-3">
          {confirmation}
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
    </div>
  );
}
