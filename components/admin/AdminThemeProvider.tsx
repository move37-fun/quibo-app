"use client";

/**
 * Admin-only light/dark theming. Applies the `dark` class to a wrapper <div>
 * around the admin shell — NOT <html> — so dark mode is scoped to /admin and the
 * marketing site is never affected, regardless of navigation. Preference (light /
 * dark / system) persists in localStorage; "system" tracks the OS setting live.
 *
 * (next-themes isn't used because it targets documentElement, which would leak
 * dark styling onto the light-only marketing pages.)
 */

import * as React from "react";
import { cn } from "@/lib/utils";

export type ThemePref = "light" | "dark" | "system";
const STORAGE_KEY = "quibo-admin-theme";

interface ThemeCtx {
  theme: ThemePref;
  resolved: "light" | "dark";
  setTheme: (t: ThemePref) => void;
}
const Ctx = React.createContext<ThemeCtx | null>(null);

function prefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches === true
  );
}

export function AdminThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  // SSR + first client render must agree (light), then we reconcile on mount.
  const [theme, setThemeState] = React.useState<ThemePref>("system");
  const [resolved, setResolved] = React.useState<"light" | "dark">("light");

  // Load the stored preference once on mount.
  React.useEffect(() => {
    const stored =
      (typeof localStorage !== "undefined" &&
        (localStorage.getItem(STORAGE_KEY) as ThemePref | null)) ||
      "system";
    setThemeState(stored);
  }, []);

  // Resolve light/dark from the preference; track the OS when "system".
  React.useEffect(() => {
    const resolve = () =>
      setResolved(
        theme === "dark" || (theme === "system" && prefersDark())
          ? "dark"
          : "light",
      );
    resolve();
    if (theme !== "system" || typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", resolve);
    return () => mq.removeEventListener("change", resolve);
  }, [theme]);

  const setTheme = React.useCallback((t: ThemePref) => {
    setThemeState(t);
    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch {
      // ignore (private mode / disabled storage)
    }
  }, []);

  return (
    <Ctx.Provider value={{ theme, resolved, setTheme }}>
      {/* The `.dark` class here scopes dark tokens to the admin subtree only.
          admin-theme also scopes the neutral palette and body-portalled controls.
          bg-background + min-h-svh keep the themed surface behind the whole
          subtree, so a viewport-height sidebar never lets the light <body> bleed
          through below the fold in dark mode. */}
      <div
        className={cn(
          "admin-theme min-h-svh bg-background",
          resolved === "dark" && "dark",
        )}
      >
        {children}
      </div>
    </Ctx.Provider>
  );
}

export function useAdminTheme(): ThemeCtx {
  const ctx = React.useContext(Ctx);
  if (!ctx)
    throw new Error("useAdminTheme must be used within AdminThemeProvider");
  return ctx;
}
