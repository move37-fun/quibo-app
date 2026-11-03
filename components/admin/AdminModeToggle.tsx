"use client";

import { MoonStar, Sun } from "lucide-react";
import { useAdminTheme } from "@/components/admin/AdminThemeProvider";
import { Button } from "@/components/ui/button";

/** Switches the displayed admin appearance, including when System is selected. */
export function AdminModeToggle() {
  const { resolved, setTheme } = useAdminTheme();
  const next = resolved === "dark" ? "light" : "dark";

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Switch to ${next} mode`}
      onClick={() => setTheme(next)}
    >
      {resolved === "dark" ? (
        <Sun aria-hidden="true" />
      ) : (
        <MoonStar aria-hidden="true" />
      )}
    </Button>
  );
}
