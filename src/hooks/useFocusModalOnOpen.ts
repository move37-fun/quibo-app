/**
 * useFocusModalOnOpen
 *
 * When a modal opens on web, moves focus into the modal content so the background
 * (which may get aria-hidden from the platform) does not retain focus. Avoids
 * the "Blocked aria-hidden on an element because its descendant retained focus"
 * accessibility warning and keeps focus in the modal for keyboard/screen reader users.
 *
 * Returns a stable id to set on the modal's content wrapper and that wrapper must
 * have tabIndex={-1} so it can receive focus programmatically (web).
 */
import { useEffect, useId } from "react";
import { Platform } from "react-native";

export function useFocusModalOnOpen(visible: boolean): string {
  const contentId = useId();

  useEffect(() => {
    if (!visible || Platform.OS !== "web") return;
    // After mount so the modal content is in the DOM; focus so background doesn't retain focus when it gets aria-hidden.
    const timeoutId = setTimeout(() => {
      const el = document.getElementById(contentId);
      if (el && typeof (el as HTMLElement).focus === "function") {
        (el as HTMLElement).focus();
      }
    }, 0);
    return () => clearTimeout(timeoutId);
  }, [visible, contentId]);

  return contentId;
}
