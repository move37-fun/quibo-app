# Cap the calculator's default expense rates at 25%

**Date:** 2026-08-03
**Status:** approved

## Problem

`TRADE_EXPENSE_RATES` in [config/tax-rates.ts](../../../config/tax-rates.ts) holds three
per-trade default expense rates above 25% — roofer `0.30`, brickie `0.28`,
groundworker `0.32`.

The other rate source, `avgExpensePct` in
[config/trade-rates.ts](../../../config/trade-rates.ts), was already brought down to
`0.25` for exactly those three trades by the sign-off commit `506672f`
("roofer/brickie/groundworker -> 0.25"). The engine's own table was never updated,
so the two sources disagree.

Today that disagreement is latent, not live: `<Calculator>` is rendered only by
`components/pseo/CalculatorSection.tsx`, which always passes
`expenseRate={avgExpensePctFor(trade.id)}` — a value already ≤ 0.25 for every trade in
`config/trades.ts`. The engine table is reached only when that override is absent: a
trade added to `config/trades.ts` without a matching `avgExpensePct` entry, or the pSEO
gate being closed again.

Direction of the fix: a **lower** expense rate means higher profit → higher tax due →
a **smaller** refund estimate. That matches the file's stated intent ("Deliberately
conservative … we under-promise"). Nowhere does this change make an estimate larger.

## Design

### 1. Name the ceiling — `config/tax-rates.ts`

Add `MAX_DEFAULT_EXPENSE_RATE = 0.25`, documented as a **policy ceiling on defaulted
rates**, not a tax rule. Its justification is the existing pSEO sign-off, so this
introduces no unsigned-off figure.

Bring the table into line: `roofer 0.30 → 0.25`, `brickie 0.28 → 0.25`,
`groundworker 0.32 → 0.25`. `plumber 0.25` and `electrician 0.22` are unchanged.
`DEFAULT_EXPENSE_RATE` stays `0.25` (already at the ceiling).

The block comment above the table currently reads "~20% is safe, up to 30% is
acceptable, 30%+ is riskier" — that sentence contradicts the new code and is rewritten
to state the ceiling.

### 2. Clamp at the single resolution point — `lib/engine/calculator.ts`

`calculateRefund` resolves the default rate in exactly one place, so one clamp covers
both sources:

```ts
const defaultRate = Math.min(
  input.expenseRate ?? expenseRateForTrade(input.trade),
  MAX_DEFAULT_EXPENSE_RATE,
);
```

`expenseRateForTrade` stays unclamped — it is the *table lookup*; clamping in both
places would be two guards for one rule.

The clamp applies **only** to the defaulted branch. A user-entered `annualExpenses`
figure stays uncapped (still bounded by `labourBase`, as before): a subbie with genuine
40% expenses must keep them.

### 3. Document the constraint — `lib/engine/types.ts`

The `expenseRate` doc comment gains a line stating it is clamped to
`MAX_DEFAULT_EXPENSE_RATE`.

### 4. Tests

- `lib/engine/calculator.test.ts` — `expenseRateForTrade("roofer")` expectation
  `0.3 → 0.25`.
- The `expenseRate: 0.4` case becomes the cap test: £40k × 0.25 = £10,000 expenses
  (was £16,000), `expensesWereDefaulted` still `true`. Renamed, since its old name
  ("honours an explicit expenseRate") would otherwise describe the opposite of what it
  asserts.
- **New:** no value in `TRADE_EXPENSE_RATES`, nor `DEFAULT_EXPENSE_RATE`, exceeds
  `MAX_DEFAULT_EXPENSE_RATE`. This is what makes the constant load-bearing — a future
  edit to the table fails CI instead of being silently clamped at runtime.
- `config/trade-rates.test.ts` — tighten `expect(pct).toBeLessThan(1)` to
  `toBeLessThanOrEqual(MAX_DEFAULT_EXPENSE_RATE)`, so the pSEO map cannot drift above
  the ceiling unnoticed either.

## Blast radius

Zero behavioural change to today's live journey — every rendered calculator supplies an
`expenseRate` already ≤ 0.25. The change corrects a latent path and adds a guard.

## Out of scope

User-entered `annualExpenses`; the CIS rate and its clamp; the values in
`avgExpensePct` (already compliant); any UI copy.
