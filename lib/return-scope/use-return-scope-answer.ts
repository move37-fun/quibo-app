"use client";

import { useEffect, useRef, useState } from "react";
import { RETURN_SCOPE_QUESTION } from "@/config/return-scope";
import {
  isScopeAnswerView,
  type ReturnScopeAnswer,
  type ReturnScopeProof,
} from "./types";

type Pending = {
  id: string;
  answer: ReturnScopeAnswer;
  questionVersion: string;
};
type State = {
  value: ReturnScopeAnswer | null;
  saved: ReturnScopeAnswer | null;
  opened: boolean;
  status: "loading" | "saving" | "ready" | "error";
  error: string | null;
};
const initial: State = {
  value: null,
  saved: null,
  opened: false,
  status: "loading",
  error: null,
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function outboxKey(proof: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(proof),
  );
  return `quibo:return-scope:${Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
function readPending(key: string): Pending | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return item &&
      uuid.test(item.id) &&
      (item.answer === "yes" || item.answer === "no")
      ? {
          id: item.id,
          answer: item.answer,
          questionVersion:
            typeof item.questionVersion === "string"
              ? item.questionVersion
              : "1",
        }
      : null;
  } catch {
    return null;
  }
}

/** Save serially, keep retry ids across remounts, and unlock only an acknowledged current No. */
export function useReturnScopeAnswer(proof: ReturnScopeProof, enabled = true) {
  // Canonical property order keeps a remounted proof on the same outbox key.
  const identity = JSON.stringify(
    proof.kind === "session"
      ? { kind: proof.kind, leadId: proof.leadId }
      : { kind: proof.kind, token: proof.token },
  );
  const [state, setState] = useState<State & { identity: string | null }>({
    ...initial,
    identity: null,
  });
  const actions = useRef<{
    change: (answer: ReturnScopeAnswer) => void;
    retry: () => void;
  }>({ change: () => {}, retry: () => {} });

  useEffect(() => {
    if (!enabled) {
      setState({ ...initial, identity });
      return;
    }
    let active = true;
    let busy = false;
    let pending: Pending | null = null;
    let key: string | null = null;
    let selected: ReturnScopeAnswer | null = null;
    let opened = false;
    const ownership = JSON.parse(identity) as ReturnScopeProof;
    const update = (next: Omit<State, "opened">) => {
      if (active) {
        selected = next.value;
        // A focus recheck may lock the guide, but must not remount its steps.
        opened =
          next.value === "yes" || next.value === null
            ? false
            : opened || (next.status === "ready" && next.saved === "no");
        setState({ ...next, opened, identity });
      }
    };
    async function request(body: Record<string, unknown>) {
      const response = await fetch("/api/return-scope-answer", {
        method: "POST",
        cache: "no-store",
        keepalive: body.action === "record",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          questionVersion: RETURN_SCOPE_QUESTION.version,
          ...body,
          proof: ownership,
        }),
      });
      const result = await response.json();
      if (
        !response.ok ||
        !result.ok ||
        (result.latest !== null && !isScopeAnswerView(result.latest))
      )
        throw new Error("Unavailable");
      return result;
    }
    async function save(event: Pending) {
      if (busy) return;
      busy = true;
      update({
        value: event.answer,
        saved: null,
        status: "saving",
        error: null,
      });
      try {
        const result = await request({ action: "record", ...event });
        if (result.acknowledgedId !== event.id || !result.latest)
          throw new Error("Unacknowledged");
        // Another mounted instance can have resumed this same UUID. Remove only
        // its matching outbox entry, never a later choice that already replaced it.
        if (key && readPending(key)?.id === event.id) {
          try {
            sessionStorage.removeItem(key);
          } catch {
            /* Server acknowledgement is authoritative. */
          }
        }
        pending = null;
        const head =
          event.questionVersion === RETURN_SCOPE_QUESTION.version
            ? result
            : await request({ action: "read" });
        update({
          value: head.latest?.answer ?? null,
          saved: head.latest?.answer ?? null,
          status: "ready",
          error: null,
        });
      } catch {
        update({
          value: event.answer,
          saved: null,
          status: "error",
          error:
            "Your answer has not been saved. Please retry before leaving this page.",
        });
      } finally {
        busy = false;
      }
    }
    async function load() {
      if (busy) return;
      busy = true;
      update({ value: selected, saved: null, status: "loading", error: null });
      try {
        if (!key) key = await outboxKey(identity);
        pending = readPending(key);
        if (pending) {
          busy = false;
          await save(pending);
          return;
        }
        const result = await request({ action: "read" });
        update({
          value: result.latest?.answer ?? null,
          saved: result.latest?.answer ?? null,
          status: "ready",
          error: null,
        });
      } catch {
        update({
          value: selected,
          saved: null,
          status: "error",
          error: "We couldn't load your saved answer. Please try again.",
        });
      } finally {
        busy = false;
      }
    }
    actions.current = {
      change: (answer) => {
        if (busy || pending || !key || answer === selected) return;
        pending = {
          id: crypto.randomUUID(),
          answer,
          questionVersion: RETURN_SCOPE_QUESTION.version,
        };
        try {
          sessionStorage.setItem(key, JSON.stringify(pending));
        } catch {
          /* Keep the in-flight event and unload guard even if storage is blocked. */
        }
        void save(pending);
      },
      retry: () => {
        if (pending) void save(pending);
        else void load();
      },
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!pending) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const refresh = () => {
      if (!busy) {
        if (pending) void save(pending);
        else void load();
      }
    };
    const navigation = (event: MouseEvent) => {
      if (
        !pending ||
        event.defaultPrevented ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link ||
        link.target === "_blank" ||
        link.download ||
        link.href.startsWith(`${location.href.split("#")[0]}#`)
      )
        return;
      if (
        !window.confirm(
          "Your answer has not finished saving. Keep this page open to retry. Leave anyway?",
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("click", navigation, true);
    void load();
    return () => {
      active = false;
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("click", navigation, true);
      actions.current = { change: () => {}, retry: () => {} };
    };
  }, [identity, enabled]);

  // Do not expose a prior case's No even for the render before this effect resets.
  const current = enabled && state.identity === identity ? state : initial;
  return {
    value: current.value,
    disabled: current.status !== "ready",
    loading: current.status === "loading",
    saving: current.status === "saving",
    error: current.error,
    canOpenTable:
      current.status === "ready" &&
      current.value === "no" &&
      current.saved === "no",
    keepTableMounted: current.opened && current.value === "no",
    change: (answer: ReturnScopeAnswer) => actions.current.change(answer),
    retry: () => actions.current.retry(),
  };
}
