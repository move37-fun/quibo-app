import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Shared chat surface for the inbox and a lead's single conversation. */
export function ChatPanel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="chat-panel"
      className={cn(
        "h-[calc(100dvh-17rem)] min-h-96 min-w-0 overflow-hidden rounded-lg border border-border bg-background md:h-[calc(100dvh-12rem)]",
        className,
      )}
      {...props}
    />
  );
}
