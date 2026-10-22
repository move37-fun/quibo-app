"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Evidence is required before either decision. The server owns authorization and the one-use permit. */
export function ProcessingHoldResolution({
  documentId,
}: {
  documentId: string;
}) {
  const router = useRouter();
  const [evidence, setEvidence] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolve = async (retry: boolean) => {
    if (working) return;
    setWorking(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/documents/${encodeURIComponent(documentId)}/processing-hold`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ resolutionEvidence: evidence.trim(), retry }),
        },
      );
      if (!response.ok)
        throw new Error(
          "The decision could not be saved. Check the Queue status and try again.",
        );
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The decision could not be saved.",
      );
    } finally {
      setWorking(false);
    }
  };
  return (
    <section
      className="space-y-3 py-3"
      aria-label="Resolve statement processing hold"
    >
      <p className="text-sm font-medium">AI reading needs staff review</p>
      <p className="text-sm text-muted-foreground">
        Check the earlier request and saved result before authorizing another
        send.
      </p>
      <label
        className="block space-y-1 text-sm"
        htmlFor={`hold-evidence-${documentId}`}
      >
        <span>Decision and evidence</span>
        <textarea
          id={`hold-evidence-${documentId}`}
          className="border-input bg-background w-full rounded-md border p-2"
          value={evidence}
          onChange={(event) => setEvidence(event.target.value)}
          minLength={10}
          maxLength={2000}
          rows={3}
          required
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={working || evidence.trim().length < 10}
          onClick={() => resolve(false)}
        >
          Resolve without retry
        </Button>
        <Button
          type="button"
          disabled={working || evidence.trim().length < 10}
          onClick={() => resolve(true)}
        >
          Authorize one retry
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
