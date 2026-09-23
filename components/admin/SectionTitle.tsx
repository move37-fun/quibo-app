/** Card title with a leading icon and an optional count suffix. */
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CardTitle } from "@/components/ui/card";

export function SectionTitle({
  icon: Icon,
  children,
  count,
}: {
  icon: LucideIcon;
  children: ReactNode;
  count?: number;
}) {
  return (
    <CardTitle className="flex items-center gap-2 text-base">
      <Icon className="size-4 text-muted-foreground" />
      {children}
      {count !== undefined ? (
        <span className="text-muted-foreground">({count})</span>
      ) : null}
    </CardTitle>
  );
}
