/** Trust strip — the four reassurance points shown on the landing screen. */

const POINTS = [
  "Conservative, accountant-set rules",
  "Flat fee from £99",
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
          <span
            aria-hidden
            className="bg-primary text-primary-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold"
          >
            ✓
          </span>
          {point}
        </li>
      ))}
    </ul>
  );
}
