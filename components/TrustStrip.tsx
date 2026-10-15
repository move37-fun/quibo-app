/** Trust strip — the four reassurance points shown on the landing screen. */

import { Check } from "lucide-react";

const POINTS = [
  "Conservative, accountant-set rules",
  "Fixed £99 fee",
  "Refund to your account",
  "Free to check",
];

export function TrustStrip({ className }: { className?: string }) {
  return (
    <ul className={className ?? "flex flex-wrap gap-x-5 gap-y-2"}>
      {POINTS.map((point) => (
        <li
          key={point}
          className="text-muted-foreground flex items-center gap-2 text-sm"
        >
          {/* strokeWidth 4: at size-3 inside a 20px pill, lucide's default 2 reads as a
              hairline where the bold tick glyph this replaced read as solid. */}
          <span
            aria-hidden
            className="bg-primary text-primary-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
          >
            <Check className="size-3" strokeWidth={4} />
          </span>
          {point}
        </li>
      ))}
    </ul>
  );
}
