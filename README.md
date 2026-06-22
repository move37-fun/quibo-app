# TaxBack — per-trade CIS tax refund calculators

Next.js (App Router, TypeScript) app that gives UK construction subcontractors a
free, **conservative estimate** of the CIS tax refund they may be owed. One
shared calculation engine, a different skin per trade. Deploys to Cloudflare
Workers via OpenNext.

> ⚠️ **All tax figures are placeholders pending Aaron's accountant sign-off.**
> See the flagged block at the top of [`config/tax-rates.ts`](config/tax-rates.ts).
> Nothing here is tax advice or a guarantee.

## How it works

- **Routes** — `/[slug]` generates one **static** page per trade from
  [`config/trades.ts`](config/trades.ts), e.g. `/plumber-tax-calculator`.
  Unknown slugs 404 (`dynamicParams = false`).
- **Engine** — [`lib/engine/calculator.ts`](lib/engine/calculator.ts) is pure,
  framework-agnostic and dependency-free (reads only the rates config). Runs on
  server or client. Returns a **range** (low / central / high), never a single
  figure.
  ```
  profit = total − expenses
  taxDue = incomeTax(profit − personalAllowance) + class4NIC(profit)
  refund = cisDeducted − taxDue
  ```
- **Rates** — every number (income-tax bands, Class 4 NIC, personal allowance,
  default CIS rate, per-trade expense averages, range spread) lives only in
  [`config/tax-rates.ts`](config/tax-rates.ts).
- **Three screens**, in [`components/Calculator.tsx`](components/Calculator.tsx):
  landing widget → inputs + result range (fires `calc_done`) → lead capture
  (fires `lead_captured`, reads `?ref=`).
- **Analytics** — all events go through `track()` in
  [`lib/analytics/track.ts`](lib/analytics/track.ts) (console stub; swap the
  `Tracker` impl to wire a provider).
- **Leads** — persistence is stubbed behind the `LeadStore` interface in
  [`lib/leads/store.ts`](lib/leads/store.ts) (in-memory; **no real DB yet**).
- **Photos** — [`<TradePhoto>`](components/TradePhoto.tsx) is a labelled
  placeholder. Drop in real, licensed photos before launch — **never
  AI-generated builder images**.

## Commands

```bash
npm run dev        # local dev server
npm test           # engine unit tests (vitest)
npm run typecheck  # tsc --noEmit
npm run build      # next build (static)
npm run preview    # build + run on the Cloudflare Workers runtime locally
npm run deploy     # build + deploy to Cloudflare
```

## Before launch

- [ ] Aaron signs off the figures in `config/tax-rates.ts` (search `TODO(aaron)`).
- [ ] Real trade photos into `<TradePhoto>`.
- [ ] Real `Tracker` and `LeadStore` implementations wired in.
