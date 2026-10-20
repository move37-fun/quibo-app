"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";

export interface FormIssue {
  target: string;
  message: string;
  reveal?: () => void;
}

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

const FormNavigationContext = createContext<{
  issues: readonly FormIssue[];
  register: (key: symbol, validate: () => readonly FormIssue[]) => () => void;
  refresh: () => void;
  validate: () => boolean;
  confirm: (action?: () => void) => void;
  isConfirming: boolean;
  registerConfirm: (action: () => void) => () => void;
  registerReveal: (target: string, reveal: () => void) => () => void;
} | null>(null);
const ValidationRevealContext = createContext<(() => void) | undefined>(
  undefined,
);

export function FormValidationScope({
  reveal,
  children,
}: {
  reveal: () => void;
  children: ReactNode;
}) {
  return (
    <ValidationRevealContext value={reveal}>{children}</ValidationRevealContext>
  );
}

/** Both Form entry points consult the same current drafts and saved answers. */
export function QuestionsFormNavigation({
  children,
  formHref,
}: {
  children: ReactNode;
  formHref?: string;
}) {
  const confirmAction = useRef<(() => void) | null>(null);
  const [isConfirming, startConfirming] = useTransition();
  // Both controls stay pending through the App Router's Form navigation.
  const confirm = useCallback((action?: () => void) => {
    startConfirming(() => (action ?? confirmAction.current)?.());
  }, []);
  const registerConfirm = useCallback((action: () => void) => {
    confirmAction.current = action;
    return () => {
      if (confirmAction.current === action) confirmAction.current = null;
    };
  }, []);
  const validators = useRef(new Map<symbol, () => readonly FormIssue[]>());
  const fieldReveals = useRef(new Map<string, () => void>());
  const registerReveal = useCallback((target: string, reveal: () => void) => {
    fieldReveals.current.set(target, reveal);
    return () => {
      if (fieldReveals.current.get(target) === reveal)
        fieldReveals.current.delete(target);
    };
  }, []);
  // The validator may live outside a closed section containing its actual field.
  const revealIssue = useCallback((issue: FormIssue) => {
    issue.reveal?.();
    fieldReveals.current.get(issue.target)?.();
  }, []);
  const attempted = useRef(false);
  const [issues, setIssues] = useState<readonly FormIssue[]>([]);
  const [focusIssue, setFocusIssue] = useState<FormIssue | null>(null);
  const register = useCallback(
    (key: symbol, validate: () => readonly FormIssue[]) => {
      validators.current.set(key, validate);
      return () => {
        validators.current.delete(key);
      };
    },
    [],
  );
  const collect = useCallback(
    () =>
      [...validators.current.values()].flatMap((validate) => [...validate()]),
    [],
  );
  const refresh = useCallback(() => {
    if (!attempted.current) return;
    const next = collect();
    setIssues((previous) =>
      JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
    );
  }, [collect]);
  const validate = useCallback(() => {
    attempted.current = true;
    const next = collect();
    setIssues(next);
    if (next[0]) {
      revealIssue(next[0]);
      setFocusIssue({ ...next[0] });
    }
    return next.length === 0;
  }, [collect, revealIssue]);
  useEffect(() => {
    if (!focusIssue) return;
    // Allow a collapsed cost group to mount its fields before finding the control.
    const timer = window.setTimeout(() => {
      const target =
        document.getElementById(focusIssue.target) ??
        (focusIssue.target.startsWith("validation-van-")
          ? document.getElementById("review-van")
          : null);
      const control =
        target?.querySelector<HTMLElement>(
          'input:not([type="hidden"]):not([aria-hidden="true"]), textarea, [role="radio"], [role="combobox"], button:not([disabled])',
        ) ?? target;
      target?.scrollIntoView?.({
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
          .matches
          ? "auto"
          : "smooth",
        block: "center",
      });
      control?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusIssue]);
  const context = useMemo(
    () => ({
      issues,
      register,
      refresh,
      validate,
      confirm,
      isConfirming,
      registerConfirm,
      registerReveal,
    }),
    [
      issues,
      register,
      refresh,
      validate,
      confirm,
      isConfirming,
      registerConfirm,
      registerReveal,
    ],
  );
  return (
    <FormNavigationContext value={context}>
      <div
        onClickCapture={(event) => {
          const anchor = (
            event.target as HTMLElement
          ).closest<HTMLAnchorElement>("a[href]");
          if (
            formHref &&
            anchor?.getAttribute("href") === formHref &&
            !validate()
          )
            event.preventDefault();
        }}
      >
        {issues.length > 0 ? (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-destructive bg-destructive/5 p-4 text-sm"
          >
            <p className="font-semibold">
              You cannot continue to Form yet. Fix the highlighted answers
              below.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {issues.map((issue) => (
                <li key={`${issue.target}:${issue.message}`}>
                  <button
                    type="button"
                    className="text-left underline underline-offset-2"
                    onClick={() => {
                      revealIssue(issue);
                      setFocusIssue({ ...issue });
                    }}
                  >
                    {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {children}
      </div>
    </FormNavigationContext>
  );
}

/** Validators read the latest render, including edits that have not been saved. */
export function useFormValidation(validate: () => readonly FormIssue[]) {
  const context = useContext(FormNavigationContext);
  const reveal = useContext(ValidationRevealContext);
  const key = useRef(Symbol("question-validator"));
  const latest = useRef(validate);
  useLayoutEffect(() => {
    latest.current = () =>
      validate().map((issue) => ({ ...issue, reveal: issue.reveal ?? reveal }));
  });
  const register = context?.register;
  useEffect(() => register?.(key.current, () => latest.current()), [register]);
  useEffect(() => {
    context?.refresh();
  });
  return context;
}

/** Show an inline error beside its field as well as in the page's error summary. */
export function FormValidationField({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  const context = useContext(FormNavigationContext);
  const reveal = useContext(ValidationRevealContext);
  const registerReveal = context?.registerReveal;
  useLayoutEffect(
    () => (reveal ? registerReveal?.(id, reveal) : undefined),
    [id, reveal, registerReveal],
  );
  const issue = context?.issues.find((item) => item.target === id);
  return (
    <div
      id={id}
      tabIndex={-1}
      data-form-invalid={Boolean(issue)}
      aria-invalid={Boolean(issue)}
      role={issue ? "group" : undefined}
      aria-describedby={issue ? `${id}-error` : undefined}
      className={
        issue
          ? "space-y-2 rounded-lg border border-destructive p-3 [&_input]:border-destructive [&_[role=combobox]]:border-destructive [&_[role=radio]]:border-destructive"
          : "contents"
      }
    >
      {children}
      {issue ? (
        <p id={`${id}-error`} className="text-sm font-medium text-destructive">
          {issue.message}
        </p>
      ) : null}
    </div>
  );
}

export function useFormNavigation() {
  return useContext(FormNavigationContext);
}

/** Register the review's current action for the footer outside its layout. */
export function ConfirmAnswersAction({ onConfirm }: { onConfirm: () => void }) {
  const navigation = useFormNavigation();
  const registerConfirm = navigation?.registerConfirm;
  useLayoutEffect(
    () => registerConfirm?.(onConfirm),
    [registerConfirm, onConfirm],
  );
  return null;
}

/** Both confirmation controls share their label, size, styling and action. */
export function ConfirmAnswersButton({
  onConfirm,
}: {
  onConfirm?: () => void;
}) {
  const navigation = useFormNavigation();
  return (
    <Button
      className="mt-5 w-full"
      size="lg"
      disabled={navigation?.isConfirming ?? false}
      aria-busy={navigation?.isConfirming ?? false}
      onClick={() =>
        navigation ? navigation.confirm(onConfirm) : onConfirm?.()
      }
    >
      {navigation?.isConfirming ? <Spinner aria-hidden="true" /> : null}
      Confirm answers
    </Button>
  );
}
