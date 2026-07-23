"use client";

/**
 * Top-bar breadcrumb for the admin shell. Derives the trail from the current
 * pathname via `breadcrumbTrail` (pure, in lib/admin/nav.ts) and renders it with
 * the shadcn breadcrumb primitives. Replaces the static "Admin" label.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { breadcrumbTrail } from "@/lib/admin/nav";

export function AdminBreadcrumb() {
  const pathname = usePathname();
  const trail = breadcrumbTrail(pathname);

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {trail.map((crumb, i) => {
          const isLast = i === trail.length - 1;
          return (
            <React.Fragment key={crumb.href ?? crumb.label}>
              <BreadcrumbItem>
                {crumb.href && !isLast ? (
                  <BreadcrumbLink render={<Link href={crumb.href} />}>
                    {crumb.label}
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
              {!isLast ? <BreadcrumbSeparator /> : null}
            </React.Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
