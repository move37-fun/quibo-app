import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type ChatPanelProps = ComponentProps<"div"> & {
  variant?: "inbox" | "lead";
};

/** Shared chat surface; the inbox fills its page's available height while the lead
 * profile keeps a capped pane below its own header and tabs. */
export function ChatPanel({
  className,
  variant = "inbox",
  ...props
}: ChatPanelProps) {
  return (
    <div
      data-slot="chat-panel"
      className={cn(
        "min-w-0 overflow-hidden rounded-lg border border-border bg-background",
        variant === "inbox"
          ? "min-h-0 flex-1"
          : "h-[min(28rem,calc(100dvh-17rem))] min-h-80 md:h-[min(32rem,calc(100dvh-12rem))] md:min-h-96",
        className,
      )}
      {...props}
    />
  );
}
