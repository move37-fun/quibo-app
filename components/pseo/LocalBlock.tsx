/** Section 7 — Local block. TOWN.
 *  Region copy + stats for the town's region. OMITTED ENTIRELY on the canonical
 *  (no-town) page — the route simply doesn't render this component there. */

import type { TownContent } from "@/lib/content/types";

export function LocalBlock({ town }: { town: TownContent }) {
  const { region } = town;
  const stats = [region.localStat1, region.localStat2].filter(
    (s): s is string => Boolean(s?.trim()),
  );

  // Nothing meaningful to show for this town or region — skip rather than render
  // an empty box. localIntro counts: a town may carry copy where its region has none.
  if (!town.localIntro && !region.localBlock && stats.length === 0) return null;

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">
        CIS refunds in {town.displayName}
      </h2>

      {/* Town-specific copy first: it is the only part of this section that
          differs between towns in the same region. */}
      {town.localIntro && (
        <p className="text-muted-foreground mt-3 max-w-xl">{town.localIntro}</p>
      )}

      {region.localBlock && (
        <p className="text-muted-foreground mt-3 max-w-xl">
          {region.localBlock}
        </p>
      )}

      {stats.length > 0 && (
        <div className="mt-7 grid gap-3 sm:grid-cols-2">
          {stats.map((stat) => (
            <div
              key={stat}
              className="border-border bg-card rounded-2xl border p-5 text-sm font-medium"
            >
              {stat}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
