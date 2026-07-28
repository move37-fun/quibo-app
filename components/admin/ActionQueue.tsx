/**
 * "Needs action" queue for the admin overview — the dashboard's answer to "who do I
 * chase today", grouped by reason and oldest-first within each group.
 *
 * Presentation only: grouping, filtering and ordering all happen in
 * lib/admin/action-queue.ts. Empty groups never reach here (that module drops them),
 * so an empty `groups` array means genuinely nothing is outstanding — which earns the
 * all-clear state rather than a wall of zeros.
 *
 * Server-safe: every row is a plain Link, no client hooks.
 */

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  FileWarning,
  type LucideIcon,
  MessageCircle,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  ActionQueueGroupKey,
  ActionQueue as Queue,
} from "@/lib/admin/action-queue";

/** Rows shown per group before deferring to the group's "view all" link. */
const PREVIEW_ROWS = 5;

const GROUP_ICONS: Record<ActionQueueGroupKey, LucideIcon> = {
  unanswered: MessageCircle,
  failed_payments: CreditCard,
  drift: FileWarning,
  stale: Clock,
};

/**
 * Only a declined charge is styled `destructive`. A closed reply window or a stale
 * status is a constraint to work around, not a failure — and the single-amber design
 * system keeps red meaningful by spending it sparingly (see lib/admin/status.ts).
 */
function flagVariant(key: ActionQueueGroupKey) {
  return key === "failed_payments" ? "destructive" : "secondary";
}

export function ActionQueue({ queue }: { queue: Queue }) {
  const allClear = queue.groups.length === 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          {allClear ? (
            <CheckCircle2 className="size-4 text-primary" />
          ) : (
            <AlertTriangle className="size-4 text-primary" />
          )}
          Needs action
          {allClear ? null : (
            <Badge variant="secondary" className="tabular-nums">
              {queue.total}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {allClear ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nothing outstanding — no unanswered messages, no failed payments,
            and every lead&apos;s paperwork is accounted for.
          </p>
        ) : (
          <div className="space-y-6">
            {queue.groups.map((group) => {
              const Icon = GROUP_ICONS[group.key];
              const hidden = group.items.length - PREVIEW_ROWS;
              return (
                <section key={group.key} className="space-y-2">
                  <div className="space-y-0.5">
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                      <Icon className="size-4 text-muted-foreground" />
                      {group.label}
                      <span className="text-muted-foreground tabular-nums">
                        {group.items.length}
                      </span>
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {group.description}
                    </p>
                  </div>

                  <ul className="divide-y divide-border rounded-md border border-border">
                    {group.items.slice(0, PREVIEW_ROWS).map((item) => (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent/40 hover:text-primary"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">
                              {item.title}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {item.detail}
                            </span>
                          </span>
                          {item.flag ? (
                            <Badge
                              variant={flagVariant(group.key)}
                              className="shrink-0"
                            >
                              {item.flag}
                            </Badge>
                          ) : null}
                        </Link>
                      </li>
                    ))}
                  </ul>

                  {hidden > 0 ? (
                    <Link
                      href={group.href}
                      className="inline-block text-xs text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                    >
                      {hidden} more →
                    </Link>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
