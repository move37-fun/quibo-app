/** Section 7b — Areas we cover. TOWN LINKS.
 *
 *  The only crawl path to a town page. Nothing else in the app links to one, and
 *  a `generated_pages` row does not make a page reachable — links do.
 *
 *  Two shapes, deliberately different:
 *    canonical page → every published town, grouped by region (one hop from the
 *                     homepage-linked trade page to all 55 towns)
 *    town page      → the siblings in THIS region only, plus a route back up.
 *
 *  Regional siblings rather than all 55 is the whole point of the split: 55
 *  outbound links repeated on 330 town pages reads as boilerplate link-farming,
 *  whereas five topically-adjacent links read as navigation.
 */

import Link from "next/link";
import type { TownLink } from "@/lib/content/types";

const LINK_CLASS = "underline underline-offset-4";
const LIST_CLASS = "mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm";

export function AreasWeCover({
  tradeSlug,
  towns,
  currentTownId,
}: {
  /** Full trade slug, e.g. "electrician-tax-calculator". */
  tradeSlug: string;
  /** Every published town (already ordered by region → priority → name). */
  towns: TownLink[];
  /** Present on a town page; switches to the regional-siblings shape. */
  currentTownId?: string;
}) {
  if (towns.length === 0) return null;

  if (currentTownId) {
    const current = towns.find((t) => t.id === currentTownId);
    // An unpublished or unknown town has no region to group by — render nothing
    // rather than a heading with no towns under it.
    if (!current) return null;

    const siblings = towns.filter(
      (t) => t.regionId === current.regionId && t.id !== currentTownId,
    );

    return (
      <section className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">
          Other areas in {current.regionDisplayName}
        </h2>
        <ul className={LIST_CLASS}>
          {siblings.map((town) => (
            <li key={town.id}>
              <Link className={LINK_CLASS} href={`/${tradeSlug}/${town.id}`}>
                {town.displayName}
              </Link>
            </li>
          ))}
          <li>
            <Link className={LINK_CLASS} href={`/${tradeSlug}`}>
              All areas
            </Link>
          </li>
        </ul>
      </section>
    );
  }

  // Group into an ordered map: `towns` arrives sorted by region, so insertion
  // order is already the display order.
  const byRegion = new Map<string, TownLink[]>();
  for (const town of towns) {
    const group = byRegion.get(town.regionId);
    if (group) group.push(town);
    else byRegion.set(town.regionId, [town]);
  }

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">Areas we cover</h2>
      <div className="mt-6 space-y-5">
        {[...byRegion.values()].map((group) => (
          <div key={group[0].regionId}>
            <h3 className="text-muted-foreground text-sm font-semibold">
              In {group[0].regionDisplayName}
            </h3>
            <ul className={LIST_CLASS}>
              {group.map((town) => (
                <li key={town.id}>
                  <Link
                    className={LINK_CLASS}
                    href={`/${tradeSlug}/${town.id}`}
                  >
                    {town.displayName}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
