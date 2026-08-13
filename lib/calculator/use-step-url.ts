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
import {
  PANE_PARAM,
  type PreparePane,
  parsePane,
  parseStep,
  STEP_PARAM,
  type Step,
} from "@/lib/calculator/steps";

/**
 * The path a step/pane pair should be reachable at, preserving every other param.
 *
 * A pane only ever accompanies "prepare_return"; every other step drops it, so a
 * stale `?pane=` cannot survive a step change and sit in the address bar.
 */
function stepUrl(step: Step, pane: PreparePane | null = null): string {
  const url = new URL(window.location.href);
  // The default step needs no parameter: a landing page URL stays clean until the
  // subbie actually does something.
  if (step === "input") url.searchParams.delete(STEP_PARAM);
  else url.searchParams.set(STEP_PARAM, step);
  if (pane && step === "prepare_return") url.searchParams.set(PANE_PARAM, pane);
  else url.searchParams.delete(PANE_PARAM);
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

/** The pane the URL is currently asking for, or null for the step's ground state. */
function requestedPane(): PreparePane | null {
  return parsePane(new URL(window.location.href).searchParams.get(PANE_PARAM));
}

/**
 * @param getContext Reads the CURRENT resume context. Called on popstate, when the
 *   caller's state has moved on from mount — so it must be a getter, not a value.
 * @param canLeave Asked before a popstate is allowed to move OFF the current step.
 *   Returning false cancels the browser's Back by re-pushing the current URL —
 *   the one hook in this file that fights the browser, and it exists because
 *   `prepare_return` holds unsaved PII that nothing may persist. Default allows
 *   every move, so callers that don't pass it behave exactly as before.
 */
export function useStepUrl(
  getContext: () => ResumeContext,
  canLeave?: (from: Step) => boolean,
): {
  step: Step;
  pane: PreparePane | null;
  setStep: (next: Step) => void;
  setPane: (next: PreparePane | null) => void;
  restore: (context: ResumeContext) => void;
} {
  const [step, setStepState] = useState<Step>("input");
  const [pane, setPaneState] = useState<PreparePane | null>(null);
  // Mirrors `step` for the callbacks, which are stable and must not close over a
  // stale render's value.
  const stepRef = useRef<Step>("input");
  const contextRef = useRef(getContext);
  const canLeaveRef = useRef(canLeave);
  useEffect(() => {
    contextRef.current = getContext;
    canLeaveRef.current = canLeave;
  }, [getContext, canLeave]);

  /** Move to a step and record it in history. */
  const setStep = useCallback((next: Step) => {
    if (next === stepRef.current) return;
    stepRef.current = next;
    // A step change always leaves any pane behind — panes belong to one step.
    window.history.pushState(null, "", stepUrl(next));
    setStepState(next);
    setPaneState(null);
  }, []);

  /**
   * Move between panes of the current step, each as its own history entry.
   *
   * Forward moves push so Back can undo them; returning to the ground state
   * (`null`) also pushes rather than going back, because the caller may be
   * handling an in-page Back button and calling `history.back()` from here would
   * race the popstate listener below.
   */
  const setPane = useCallback((next: PreparePane | null) => {
    if (next === null && requestedPane() === null) return;
    setPaneState(next);
    window.history.pushState(null, "", stepUrl(stepRef.current, next));
  }, []);

  const apply = useCallback((next: Step) => {
    stepRef.current = next;
    setStepState(next);
  }, []);

  /**
   * Adopt the step the URL asks for, as far as `context` allows. Call once, after
   * rehydrating from storage. A genuine no-op when the URL carries no step
   * parameter at all — the common clean-landing-page case must write nothing.
   *
   * A parameter that IS present but doesn't parse (stale, hand-edited, or a token
   * from a future build) is treated as an "input" request rather than a second
   * no-op: it clamps to "input" same as any other unreachable step, and — unlike
   * the old behaviour — the bad token still gets stripped below. Leaving it in the
   * address bar would ask the same question on every refresh.
   *
   * A `?pane=` on a cold load is deliberately DISCARDED rather than adopted. The
   * step it belongs to (`prepare_return`) can never be restored — clampStep
   * refuses it — so a pane restored here would be a pane of a step nobody is on.
   */
  const restore = useCallback(
    (context: ResumeContext) => {
      const raw = rawStepParam();
      if (raw === null) return;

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
      const current = stepRef.current;

      // ── Moving WITHIN the step we are already on ────────────────────────────
      // Only the pane changed, so the step must not be re-clamped. This is what
      // makes Back work inside `prepare_return` at all: clampStep NEVER returns
      // "prepare_return" (a URL must not be able to mount a form that hard-codes
      // the four declaration confirmations), so re-clamping here would eject the
      // subbie to the declaration gate on a Back that never left the step.
      //
      // Trusting the token is safe ONLY because the step is already live in
      // memory: we got here through DeclarationGate in this mount. A cold load
      // still goes through `restore`, which starts from "input" and clamps.
      if (asked === current) {
        setPaneState(requestedPane());
        return;
      }

      // ── Leaving the step ───────────────────────────────────────────────────
      // Give the caller a veto. `prepare_return` holds PII that nothing may
      // persist, so a Back out of a half-typed form destroys work with no way to
      // recover it — the one case worth cancelling a navigation for.
      if (canLeaveRef.current && !canLeaveRef.current(current)) {
        // Undo the browser's move. Pushing the CURRENT url (rather than calling
        // history.forward()) keeps this synchronous and self-contained; the entry
        // we just returned from is re-created, so a second Back asks again.
        window.history.pushState(null, "", stepUrl(current, requestedPane()));
        return;
      }

      // Re-clamp: the state behind a step can have gone away since that history
      // entry was written.
      apply(clampStep(asked, contextRef.current()));
      setPaneState(null);
      // Deliberately no history write — the browser has already moved the entry,
      // and writing back would fight it.
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [apply]);

  return { step, pane, setStep, setPane, restore };
}
