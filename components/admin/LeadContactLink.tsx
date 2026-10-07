"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

/** Keep contact rows compact, with an accessible full-value view when clipped. */
export function LeadContactLink({
  value,
  href,
  label,
}: {
  value: string;
  href: string;
  label: string;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed value changes the rendered text width even when the row size stays constant.
  useEffect(() => {
    const link = linkRef.current;
    if (!link) return;
    // Measure the entire row so adding the disclosure cannot cause resize flicker.
    const row = link.parentElement;
    if (!row) return;
    const measure = () => setIsTruncated(link.scrollWidth > row.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [value]);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <a
        ref={linkRef}
        href={href}
        className="min-w-0 flex-1 truncate hover:underline"
      >
        {value}
      </a>
      {isTruncated ? (
        <Popover>
          <PopoverTrigger
            aria-label={`See full ${label.toLowerCase()}`}
            render={<Button variant="subtle-link" size="xs" />}
          >
            See more
          </PopoverTrigger>
          <PopoverContent align="end" className="max-w-[calc(100vw-2rem)]">
            <PopoverTitle>{label}</PopoverTitle>
            <a href={href} className="break-all hover:underline">
              {value}
            </a>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
