/**
 * A small count pill for a sidebar nav item. Server-safe (no hooks), so the admin layout
 * can render it directly.
 *
 * NOT components/ui/sidebar.tsx's SidebarMenuBadge: that primitive carries
 * `group-data-[collapsible=icon]:hidden`, so it disappears when the sidebar collapses to
 * icons — the one state where an unanswered customer most needs to stay visible. Owning
 * the element here means owning both states, instead of racing two display utilities
 * whose winner depends on stylesheet order rather than class order.
 *
 * `count` <= 0 renders nothing at all. A "0" pill is not information.
 */

import { cn } from "@/lib/utils";

/** Above this, the pill would start widening the nav item. */
const MAX_SHOWN = 99;

export function NavCountBadge({
  count,
  /** Full sentence for assistive tech and the hover title, e.g. "3 threads awaiting a reply". */
  label,
  className,
}: {
  count: number;
  label: string;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      role="status"
      aria-label={label}
      // No `title` here: this span carries `pointer-events-none` (below) so clicks
      // fall through to the nav item, which also means it's never a hover target —
      // a `title` attribute would sit there looking functional and never fire. The
      // sentence reaches a sighted user instead via the sidebar item's own `tooltip`
      // (see AppSidebar), and a screen reader via `aria-label` above.
      className={cn(
        // Absolute so it can sit on the icon once the label text is hidden.
        //
        // Two placements, because the menu button changes shape. Expanded, it is a
        // 32px-high row with a label, and the pill belongs on that row's centre line —
        // pinned to `top-1` it read noticeably high. Collapsed (`data-collapsible=icon`)
        // the button becomes a 32px square holding only the icon, and a centred pill
        // would sit across the middle of that icon; the top-right corner is both the
        // conventional place for a count on an icon and the one that obscures least.
        "pointer-events-none absolute top-1/2 right-1 flex h-4 min-w-4 -translate-y-1/2 items-center justify-center",
        "group-data-[collapsible=icon]:top-1 group-data-[collapsible=icon]:translate-y-0",
        "rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums select-none",
        className,
      )}
    >
      {count > MAX_SHOWN ? `${MAX_SHOWN}+` : count}
    </span>
  );
}
