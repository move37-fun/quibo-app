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

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AdminBucket } from "@/lib/admin/files";

type FailureKind = "unavailable" | "audit" | "popup";

export function FileLink({
  bucket,
  path,
  documentId,
  messageId,
  name,
  appearance = "button",
}: {
  documentId?: string;
  messageId?: string;
  bucket?: AdminBucket;
  path?: string;
  name?: string;
  appearance?: "button" | "link" | "heading";
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FailureKind | null>(null);

  async function open() {
    setLoading(true);
    setError(null);
    // Create the tab within the user gesture; awaiting the URL first triggers popup blockers.
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("popup");
      setLoading(false);
      return;
    }
    tab.opener = null;
    // Keep the lead-details URL out of the storage request, as noreferrer did previously.
    const referrerPolicy = tab.document.createElement("meta");
    referrerPolicy.name = "referrer";
    referrerPolicy.content = "no-referrer";
    tab.document.head.append(referrerPolicy);
    try {
      const res = await fetch("/api/admin/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          messageId
            ? { messageId }
            : documentId
              ? { documentId }
              : { bucket, path },
        ),
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (res.ok && data?.url) {
        tab.location.href = data.url;
      } else {
        tab.close();
        setError(data?.error === "audit_unavailable" ? "audit" : "unavailable");
      }
    } catch {
      tab.close();
      setError("unavailable");
    } finally {
      setLoading(false);
    }
  }

  const label = loading
    ? "Opening…"
    : error === "popup"
      ? "Allow pop-ups. Retry"
      : error === "audit"
        ? "Can't log access. Retry"
        : error === "unavailable"
          ? "Unavailable. Retry"
          : (name ?? "Open file");

  // Keep the document title stable during opening and failures; the same audited
  // access flow serves the header, with its new-tab effect exposed to assistive tech.
  if (appearance === "heading") {
    return (
      <span className="inline-flex max-w-full flex-col gap-1">
        <button
          type="button"
          onClick={open}
          disabled={loading}
          aria-label={`${name ?? "Open file"}, opens in a new tab`}
          title="Opens in a new tab"
          className="group inline-flex max-w-full items-start gap-2 rounded-sm text-left outline-none underline-offset-4 hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <span className="break-all">{name ?? "Open file"}</span>
          <ExternalLink
            aria-hidden
            className="mt-0.5 size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          />
        </button>
        {loading || error ? (
          <span
            role={error ? "alert" : "status"}
            className={
              error
                ? "text-xs font-normal text-destructive"
                : "text-xs font-normal text-muted-foreground"
            }
          >
            {label}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <Button
      type="button"
      variant={appearance === "link" ? "ghost" : "outline"}
      size="sm"
      onClick={open}
      disabled={loading}
      aria-label={
        appearance === "link" && messageId
          ? `${name ?? "Open file"}, opens in a new tab`
          : undefined
      }
      className={
        appearance === "link"
          ? "h-auto max-w-full justify-start whitespace-normal p-0 text-left underline underline-offset-4"
          : "max-w-full justify-start"
      }
    >
      <span className={appearance === "link" ? "break-all" : "truncate"}>
        {label}
      </span>
    </Button>
  );
}
