"use client";

import { useEffect, useState } from "react";
import { ParseProgressList } from "@/components/upload/ParseProgressList";

/** Mount the real Documents manager against a synthetic, read-only status response. */
export function DocumentsPreview() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (String(input).startsWith("/api/")) {
        if (String(input) !== "/api/upload/parse-status") {
          return Response.json(
            { error: "Preview is read-only" },
            { status: 403 },
          );
        }
        return Response.json({
          ok: true,
          progress: {
            files: [
              {
                name: "Example bank statement.pdf",
                family: "bank",
                state: "read",
                removeRef: "preview-bank-statement",
              },
            ],
            uploads: [],
            read: 1,
            total: 1,
            spendLines: 12,
            merchants: 3,
            sorting: [],
            categorised: "done",
            reviewComplete: true,
            blockedFamilies: [],
            cis: null,
            restarted: false,
          },
        });
      }
      return original(input, init);
    };
    setReady(true);
    return () => {
      window.fetch = original;
    };
  }, []);

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">Documents</h1>
      <p className="text-muted-foreground text-sm">
        Local preview with synthetic data. Select “Continue to Questions” to see
        the requirements alert.
      </p>
      {ready && (
        <ParseProgressList
          token="development-preview"
          presentation="documents"
          nextHref="#questions"
        />
      )}
    </main>
  );
}
