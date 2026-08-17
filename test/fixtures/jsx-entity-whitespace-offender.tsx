/**
 * Fixture for test/jsx-entity-whitespace.test.ts — DO NOT "fix" the copy below.
 *
 * The first paragraph is the exact shape Turbopack breaks (a multi-line text node
 * carrying an HTML entity, opening with a space after an expression); it shipped to
 * production as "a typical plumberexpense profile". It exists so the scan that guards
 * the real components can be shown to still detect the fault. The second paragraph is
 * the fixed form and must NOT be flagged.
 *
 * Nothing renders this, and test/ is outside the scan's own roots (components, app).
 */

export function Offender({ trade }: { trade: string }) {
  return (
    <>
      <p>
        {trade} expense profile. Here&rsquo;s roughly how it works out, over
        enough words to span a second line.
      </p>
      <p>
        {trade} expense profile. Here’s roughly how it works out, over enough
        words to span a second line.
      </p>
    </>
  );
}
