/**
 * <TradePhoto> — a labelled placeholder for a REAL trade photo.
 *
 * ⚠️ Deliberately a placeholder. Drop a genuine, licensed photo of a real
 *    tradesperson in here before launch. NEVER use AI-generated builder images.
 *
 * Pass `src` once a real asset exists and it renders the photo instead.
 */

interface TradePhotoProps {
  alt: string;
  /** Real photo URL. When omitted, the labelled placeholder renders. */
  src?: string;
  className?: string;
}

export function TradePhoto({ alt, src, className }: TradePhotoProps) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={src}
        alt={alt}
        className={`h-full w-full object-cover ${className ?? ""}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-[var(--color-ink-soft)] ${className ?? ""}`}
    >
      {/* Diagonal hazard-tape pattern to read unmistakably as a placeholder. */}
      <div
        aria-hidden
        className="absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            "repeating-linear-gradient(45deg, var(--accent) 0 16px, transparent 16px 32px)",
        }}
      />
      <div className="relative z-10 px-4 text-center">
        <span className="block text-xs font-semibold uppercase tracking-widest text-[var(--accent-text)]">
          Photo placeholder
        </span>
        <span className="mt-1 block text-sm text-[var(--color-slate-light)]">
          {alt}
        </span>
        <span className="mt-2 block text-[11px] text-[var(--color-slate-light)]/70">
          Real, licensed photo only — never AI-generated.
        </span>
      </div>
    </div>
  );
}
