"use client";

/**
 * The calculator's step, mirrored into the URL.
 *
 * - forward transitions pushState, so Back walks the flow instead of leaving the page
 * - popstate re-reads the parameter, re-clamps it and moves the step, writing nothing back
 * - `restore` is called once by the caller after it rehydrates figures from storage:
 *   it clamps the requested step and normalises the URL if the request wasn't honoured
 *
 * window.history directly, NOT router.replace: this page is dynamically rendered,
 * so a router navigation would trigger an RSC refetch (and can move scroll) for
 * what is purely a client-side step change. Next supports history.pushState for
 * exactly this case.
 *
 * The step token is coarse and carries no figures — see lib/calculator/resume.ts
 * for why nothing monetary may appear in the URL.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { clampStep, type ResumeContext } from "@/lib/calculator/resume";
import { parseStep, STEP_PARAM, type Step } from "@/lib/calculator/steps";

/**
 * The path a step should be reachable at, preserving every other param.
 */
function stepUrl(step: Step): string {
  const url = new URL(window.location.href);
  // The default step needs no parameter: a landing page URL stays clean until the
  // subbie actually does something.
  if (step === "input") url.searchParams.delete(STEP_PARAM);
  else url.searchParams.set(STEP_PARAM, step);
  // "pane" is no longer part of this hook's vocabulary (Stage 1 retired the
  // step it accompanied, "prepare_return"), but an old bookmark or shared link
  // can still carry one. Strip it unconditionally so it can't sit in the
  // address bar forever — nothing reads it, but a URL this hook writes should
  // not carry a stale parameter from a retired feature.
  url.searchParams.delete("pane");
  return `${url.pathname}${url.search}${url.hash}`;
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/** The raw, unvalidated `step` query value, or null when the URL carries none. */
function rawStepParam(): string | null {
  return new URL(window.location.href).searchParams.get(STEP_PARAM);
}

/** The step the URL is currently asking for, or null when it isn't asking. */
function requestedStep(): Step | null {
  return parseStep(rawStepParam());
}

/**
 * @param getContext Reads the CURRENT resume context. Called on popstate, when the
 *   caller's state has moved on from mount — so it must be a getter, not a value.
 */
export function useStepUrl(getContext: () => ResumeContext): {
  step: Step;
  setStep: (next: Step) => void;
  restore: (context: ResumeContext) => void;
} {
  const [step, setStepState] = useState<Step>("input");
  // Mirrors `step` for the callbacks, which are stable and must not close over a
  // stale render's value.
  const stepRef = useRef<Step>("input");
  const contextRef = useRef(getContext);
  useEffect(() => {
    contextRef.current = getContext;
  }, [getContext]);

  /** Move to a step and record it in history. */
  const setStep = useCallback((next: Step) => {
    if (next === stepRef.current) return;
    stepRef.current = next;
    window.history.pushState(null, "", stepUrl(next));
    setStepState(next);
  }, []);

  const apply = useCallback((next: Step) => {
    stepRef.current = next;
    setStepState(next);
  }, []);

  /**
   * Adopt the step the URL asks for, as far as `context` allows. Call once, after
   * rehydrating from storage. Fresh visitors keep the clean landing URL; stored
   * estimates resume their result even when an old history entry has no step.
   *
   * A parameter that IS present but doesn't parse (stale, hand-edited, or a token
   * from a future build) is treated as an "input" request rather than a second
   * no-op: it clamps to the current outcome, and — unlike
   * the old behaviour — the bad token still gets stripped below. Leaving it in the
   * address bar would ask the same question on every refresh.
   */
  const restore = useCallback(
    (context: ResumeContext) => {
      const raw = rawStepParam();
      const clamped = clampStep(parseStep(raw) ?? "input", context);
      apply(clamped);

      // Normalise: replaceState (not push — this is a correction, not a
      // navigation) whenever the canonical URL for the step we actually adopted
      // differs from the one we were given. Covers both a clamped step and a
      // redundant ?step=input, and makes a further refresh idempotent.
      const target = stepUrl(clamped);
      if (target !== currentPath())
        window.history.replaceState(null, "", target);
    },
    [apply],
  );

  useEffect(() => {
    function onPopState() {
      const asked = requestedStep() ?? "input";
      // Re-clamp: the state behind a step can have gone away since that history
      // entry was written. The step union now ends at "capture" (nothing past it
      // is reachable at all, so there is no longer an in-step pane to preserve
      // and no PII form whose Back needs a veto), so every popstate simply
      // re-reads the parameter, re-clamps it and applies it.
      const clamped = clampStep(asked, contextRef.current());
      apply(clamped);
      // Replace only a retired input entry; do not create a new Back-loop entry.
      if (clamped !== asked)
        window.history.replaceState(null, "", stepUrl(clamped));
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [apply]);

  return { step, setStep, restore };
}
