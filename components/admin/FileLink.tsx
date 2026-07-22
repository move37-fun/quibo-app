"use client";

/**
 * Opens a private-bucket file. Fetches a fresh short-lived signed URL from the
 * admin route on click (so the link is never stale) and opens it in a new tab —
 * the browser renders PDFs/images inline there. Never embeds the URL in the page
 * source.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AdminBucket } from "@/lib/admin/files";

export function FileLink({
  bucket,
  path,
  name,
}: {
  bucket: AdminBucket;
  path: string;
  name?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function open() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/admin/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bucket, path }),
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
      } | null;
      if (res.ok && data?.url) {
        window.open(data.url, "_blank", "noopener,noreferrer");
      } else {
        setError(true);
      }
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={open}
      disabled={loading}
      className="max-w-full justify-start"
    >
      <span className="truncate">
        {loading
          ? "Opening…"
          : error
            ? "Unavailable — retry"
            : (name ?? "Open file")}
      </span>
    </Button>
  );
}
