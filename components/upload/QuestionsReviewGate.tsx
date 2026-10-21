"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import SpinnerBlurDemo from "@/components/shadcn-studio/spinner/spinner-08";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";

/** Recheck restored Questions without replacing the page with a blank interstitial. */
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
  const verifiedRef = useRef(false);
  const kind = ownership.kind;
  const credential =
    ownership.kind === "token" ? ownership.token : ownership.leadId;

  useEffect(() => {
    let canceled = false;
    let generation = 0;
    let inFlight = false;
    const conceal = () => {
      generation += 1;
      verifiedRef.current = false;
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
          verifiedRef.current = false;
          setVerified(false);
          router.replace(reviewHref);
          return;
        }
        verifiedRef.current = true;
        setVerified(true);
      } catch {
        if (!canceled && generation === requestGeneration) {
          verifiedRef.current = false;
          setVerified(false);
        }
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
    // A verified page is rechecked on restore, and answer saves are guarded
    // server-side. Repeating this expensive read while it stays open slows
    // the customer's answer saves and refreshes.
    const timer = setInterval(() => {
      if (!verifiedRef.current) void check();
    }, 4_000);
    return () => {
      canceled = true;
      clearInterval(timer);
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [kind, credential, reviewHref, router]);

  return <SpinnerBlurDemo loading={!verified}>{children}</SpinnerBlurDemo>;
}
