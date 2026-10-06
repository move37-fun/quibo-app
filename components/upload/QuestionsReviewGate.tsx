"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";

/** Hide stale Questions UI before a history restore can reuse it. */
export function QuestionsReviewGate({
  ownership,
  reviewHref,
  children,
}: {
  ownership: AnswerOwnership;
  reviewHref: string;
  children: ReactNode;
}) {
  const router = useRouter();
  // Cached navigation may reuse old server output. Check before showing controls.
  const [verified, setVerified] = useState(false);
  const kind = ownership.kind;
  const credential =
    ownership.kind === "token" ? ownership.token : ownership.leadId;

  useEffect(() => {
    let canceled = false;
    let generation = 0;
    let inFlight = false;
    const conceal = () => {
      generation += 1;
      flushSync(() => setVerified(false));
    };
    const check = async () => {
      if (document.visibilityState === "hidden" || inFlight) return;
      inFlight = true;
      const requestGeneration = ++generation;
      try {
        const response = await fetch("/api/upload/ai-review-status", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ownership:
              kind === "token"
                ? { kind, token: credential }
                : { kind, leadId: credential },
          }),
        });
        const body = response.ok ? await response.json() : null;
        if (canceled || generation !== requestGeneration) return;
        if (body?.reviewComplete !== true) {
          setVerified(false);
          router.replace(reviewHref);
          return;
        }
        setVerified(true);
      } catch {
        if (!canceled && generation === requestGeneration) setVerified(false);
      } finally {
        inFlight = false;
      }
    };
    const restore = () => {
      conceal();
      void check();
    };
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", restore);
    void check();
    const timer = setInterval(() => void check(), 4_000);
    return () => {
      canceled = true;
      clearInterval(timer);
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [kind, credential, reviewHref, router]);

  return (
    <>
      <div hidden={!verified} inert={!verified}>
        {children}
      </div>
      {!verified && (
        <div className="mx-auto max-w-3xl p-6" role="status">
          Checking AI review completion…
          <a href={reviewHref} className="mt-3 block underline">
            Return to AI review
          </a>
        </div>
      )}
    </>
  );
}
