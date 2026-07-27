"use client";

/**
 * Opens a private-bucket file. Fetches a fresh short-lived signed URL from the
 * admin route on click (so the link is never stale) and opens it in a new tab —
 * the browser renders PDFs/images inline there. Never embeds the URL in the page
 * source.
 *
 * Two distinct failures, because they need different reactions: the file is missing
 * (retrying won't help) versus the access couldn't be recorded, so the route refused to
 * hand it over (retrying probably will — see the fail-closed policy in
 * app/api/admin/file-url/route.ts). One shared message would leave an admin retrying a
 * file that isn't there, or giving up on one that is.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AdminBucket } from "@/lib/admin/files";

type FailureKind = "unavailable" | "audit";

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
  const [error, setError] = useState<FailureKind | null>(null);

  async function open() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bucket, path }),
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (res.ok && data?.url) {
        window.open(data.url, "_blank", "noopener,noreferrer");
      } else {
        setError(data?.error === "audit_unavailable" ? "audit" : "unavailable");
      }
    } catch {
      setError("unavailable");
    } finally {
      setLoading(false);
    }
  }

  const label = loading
    ? "Opening…"
    : error === "audit"
      ? "Can't log access — retry"
      : error === "unavailable"
        ? "Unavailable — retry"
        : (name ?? "Open file");

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={open}
      disabled={loading}
      className="max-w-full justify-start"
    >
      <span className="truncate">{label}</span>
    </Button>
  );
}
