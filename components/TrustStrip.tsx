/** Trust strip — the four reassurance points shown on the landing screen. */

const POINTS = [
  "Conservative, accountant-set rules",
  "Flat fee, never a cut",
  "Refund to your account",
  "Free to check",
];

export function TrustStrip({ className }: { className?: string }) {
  return (
    <ul className={className ?? "flex flex-wrap gap-x-5 gap-y-2"}>
      {POINTS.map((point) => (
        <li
          key={point}
          className="flex items-center gap-2 text-sm text-[var(--color-slate-light)]"
        >
          <span
            aria-hidden
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-[var(--accent-ink)]"
          >
            ✓
          </span>
          {point}
        </li>
      ))}
    </ul>
  );
}
