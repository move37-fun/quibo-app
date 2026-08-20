<!-- Improved compatibility of back to top link: See: https://github.com/othneildrew/Best-README-Template/pull/73 -->
<a id="readme-top"></a>

<!-- PROJECT SHIELDS -->
[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![License][license-shield]][license-url]

<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/move37-fun/quibo-app">
    <img src="public/brandmark.svg" alt="Quibo brandmark" width="80" height="80">
  </a>

<h3 align="center">TaxBack — Quibo</h3>

  <p align="center">
    Per-trade CIS tax-refund calculators for UK construction subcontractors.
    One pure engine, a different skin per trade.
    <br />
    <a href="CLAUDE.md"><strong>Explore the dev guide »</strong></a>
    <br />
    <br />
    <a href="https://quibo.co.uk">View Demo</a>
    &middot;
    <a href="https://github.com/move37-fun/quibo-app/issues/new?labels=bug">Report Bug</a>
    &middot;
    <a href="https://github.com/move37-fun/quibo-app/issues/new?labels=enhancement">Request Feature</a>
  </p>
</div>

<!-- TABLE OF CONTENTS -->
<details>
  <summary>Table of Contents</summary>
  <ol>
    <li>
      <a href="#about-the-project">About The Project</a>
      <ul>
        <li><a href="#built-with">Built With</a></li>
      </ul>
    </li>
    <li>
      <a href="#getting-started">Getting Started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
      </ul>
    </li>
    <li>
      <a href="#usage">Usage</a>
      <ul>
        <li><a href="#how-it-works">How It Works</a></li>
        <li><a href="#commands">Commands</a></li>
        <li><a href="#deployment--environments">Deployment &amp; Environments</a></li>
      </ul>
    </li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license">License</a></li>
    <li><a href="#contact">Contact</a></li>
    <li><a href="#acknowledgments">Acknowledgments</a></li>
  </ol>
</details>

<!-- ABOUT THE PROJECT -->
## About The Project

**TaxBack** (under the **Quibo** brand) is a per-trade **CIS tax-refund calculator** for
UK construction subcontractors. A subcontractor picks their trade, enters one figure
(total paid before deductions), and gets a **conservative estimated refund range** plus an
optional lead-capture step ("want the exact figure?").

One shared, pure calculation engine powers every trade; each trade is a thin "skin"
(headline, copy). The product is a marketing landing + calculator + lead capture, plus
optional **document-intake** steps — a bank-statement upload inside the calculator and a
CIS-document upload behind a tokenised link. There are **no** automated bank feeds and no
auth: intake is manual file upload, and the calculator stays a single-pass estimate
(nothing recomputes from the uploaded files). A flat one-off Stripe fee is **built but
gated off and not mounted** in the live flow (see [How It Works](#how-it-works)), so
nothing is charged today.

> [!NOTE]
> **The engine's tax rates are accountant-signed-off for the 2025/26 tax year.**
> [`config/tax-rates.ts`](config/tax-rates.ts) holds the confirmed HMRC 2025/26 income-tax
> bands, Class 4 NIC, personal allowance (£12,570) and accountant-endorsed per-trade
> expense averages — no placeholders. Output is still an **estimate**, not tax advice and
> not a guarantee: the UI says "Estimate — confirm before you file", and filing free
> directly with HMRC is always an option.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

### Built With

* [![Next][Next.js]][Next-url]
* [![React][React.js]][React-url]
* [![TypeScript][TypeScript.com]][TypeScript-url]
* [![Tailwind][Tailwind.com]][Tailwind-url]
* [![Cloudflare][Cloudflare.com]][Cloudflare-url]
* [![Supabase][Supabase.com]][Supabase-url]
* [![Vitest][Vitest.com]][Vitest-url]

Routing uses two dynamic segments — [`app/[slug]/page.tsx`](app/%5Bslug%5D/page.tsx) (trade page)
and the nested [`app/[slug]/[town]/page.tsx`](app/%5Bslug%5D/%5Btown%5D/page.tsx) (town variant).
Pages are **dynamically server-rendered with ISR** (`revalidate = 300` — re-fetched at most every
5 min), reading trade/town content and publish state from Supabase, so they are **not** prebuilt;
an unknown or unpublished slug `notFound()`s (404). Styling is **Tailwind CSS v4**
(CSS-first `@theme`, no `tailwind.config.js`) with **shadcn/ui** components, themed to a single
amber brand hue. The app is bundled into a Cloudflare Worker via **OpenNext**.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- GETTING STARTED -->
## Getting Started

To get a local copy up and running, follow these steps.

### Prerequisites

A recent Node (see [`.nvmrc`](.nvmrc); **≥ 22**) and npm.

* node + npm
  ```sh
  nvm use        # picks up .nvmrc
  npm install npm@latest -g
  ```

### Installation

1. Clone the repo
   ```sh
   git clone https://github.com/move37-fun/quibo-app.git
   cd quibo-app
   ```
2. Install NPM packages
   ```sh
   npm install
   ```
3. (Optional) Copy the example env vars for local Supabase/Cloudflare bindings
   ```sh
   cp .dev.vars.example .dev.vars
   ```
4. Start the dev server
   ```sh
   npm run dev      # http://localhost:3000
   ```

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- USAGE EXAMPLES -->
## Usage

### How It Works

- **Routes** — `/[slug]` serves a trade page (e.g. `/plumber-tax-calculator`), with
  `/[slug]/[town]` for town variants. Trades come from
  [`config/trades.ts`](config/trades.ts); pages are **dynamically server-rendered with 5-min ISR**
  (`revalidate = 300`), reading content + publish state from Supabase — not prebuilt. An unknown or
  unpublished slug 404s (`notFound()`).
- **Engine** — [`lib/engine/calculator.ts`](lib/engine/calculator.ts) is pure,
  framework-agnostic and dependency-free (reads only the rates config). Runs identically on
  server or client. Returns a **range** (low / central / high), never a single figure:
  ```
  profit = total − expenses
  taxDue = incomeTax(profit − personalAllowance) + class4NIC(profit)
  refund = cisDeducted − taxDue
  ```
- **Engine rates** — every number the calculator uses (income-tax bands, Class 4 NIC,
  personal allowance, default CIS rate, per-trade expense averages, range spread) lives only
  in [`config/tax-rates.ts`](config/tax-rates.ts). These are **signed off for 2025/26 and
  ungated** — the engine reads them directly, no flag in front.
- **pSEO trade rates** — the trade-average expense % shown on the programmatic-SEO
  trade/town pages is a **separate** file, [`config/trade-rates.ts`](config/trade-rates.ts),
  behind its own `RATES_SIGNED_OFF` gate (currently **`true`**). It's on a **labour-only
  basis** (materials handled separately) and is **never stored or read from Supabase** — the
  regulated number stays in code. Going live is the one-line `RATES_SIGNED_OFF` flip; while
  it's `false` the pSEO calculator renders an inert "estimate available soon" state and never
  a £ figure.
- **Calculator steps**, in [`components/Calculator.tsx`](components/Calculator.tsx): landing
  widget → inputs + result range (fires `calc_done`) → lead capture (fires `lead_captured`,
  reads `?ref=`) → an **optional bank-statement upload** step the user can skip.
- **Analytics** — all events go through `track()` in
  [`lib/analytics/track.ts`](lib/analytics/track.ts); the default tracker POSTs them to
  [`app/api/events/route.ts`](app/api/events/route.ts), persisted to an `events` table (swap
  the `Tracker` impl to wire another provider). The calculator inputs and result range live
  **only** as JSON on the `calc_done` event — there is no separate "case" record.
- **Leads** — persistence is behind the `LeadStore` interface in
  [`lib/leads/store.ts`](lib/leads/store.ts), with a Supabase-backed route at
  [`app/api/leads/route.ts`](app/api/leads/route.ts).
- **Document intake** — two upload paths collect source documents as **files + metadata only**
  (private Supabase Storage buckets; nothing parses or recomputes from them): the in-calculator
  **bank-statement upload** (`app/api/bank-statements/submit`) and a **CIS-document upload** on a
  tokenised page at [`app/upload/[token]/page.tsx`](app/upload/%5Btoken%5D/page.tsx) (single-use
  link minted by ops, PII encrypted at rest). The **return-declaration gate**
  ([`components/declaration/DeclarationGate.tsx`](components/declaration/DeclarationGate.tsx)) is
  now **wired into the CIS-document upload flow** (`CisUploadForm`): it's a flat
  **four-statement** pre-submit confirmation (all four required, no risk-scoring), versioned via
  `DECLARATION_VERSION = "2026-07-01"` in [`config/declaration.ts`](config/declaration.ts), and it
  POSTs `app/api/return-declaration` to persist a `return_declarations` row **as evidence before
  any document is submitted**. There is **no** compute engine (parse/categorise/recompute) and no
  accountant handoff.
- **HMRC box-by-box assist** — [`config/hmrc-boxes.ts`](config/hmrc-boxes.ts) drives a
  **read-only SA103S** (Self-employment short, the simplified <£90k route) assist reached from the
  calculator's terminal step, telling the subbie which engine figure goes in which numbered box:
  **9** turnover, **20** total allowable expenses, **21** net profit, **38** CIS. Quibo **never
  submits and collects no new PII** — every value comes from the estimate the engine already
  produced. The mapping is behind `HMRC_BOXES_SIGNED_OFF` (currently **`true`**) and
  `SA103S_FORM_VERSION = "2025-26"`: Aaron has signed off the box numbers, so the guide now
  presents them as confirmed (while `false` each row shows a "box number to be confirmed" state).
  Values stay framed as estimates ("confirm before you file", free gov.uk route linked). Aaron's
  overriding rule: the **trade-average expense % must never feed a filing figure** — box 20 must be
  real expenses, so it (and the box-21 net profit that depends on it) degrades to "you enter this
  yourself" whenever the estimate defaulted expenses to a trade average. The companion
  paper-return generator, [`lib/filing/sa103s-return.ts`](lib/filing/sa103s-return.ts), models the
  return and renders a print-ready HTML aid, while
  [`lib/filing/sa103s-pdf.ts`](lib/filing/sa103s-pdf.ts) fills the **real official HMRC SA100 +
  SA103S** and is **live for customers** behind `PAPER_POST_FLOW_ENABLED`: an 11-page PDF (a
  keep-back cover sheet, TR1–TR8 with HMRC's guidance sheet removed, then SES1–2). The signature
  and its date are deliberately never filled — the subbie signs, so the cover sheet reminds them.
- **Billing** — [`config/billing.ts`](config/billing.ts) defines a **one-off Stripe fee** taken
  via a **saved-card mandate** (SetupIntent up front → off-session PaymentIntent at handover) —
  **not** a % of the refund, **not** a subscription. It is **mounted** in the live flow
  (dashboard authorisation step) and **`BILLING_ENABLED` is `true`** as of 13 Aug 2026. There
  are **two prices, one per cohort**: the launch cohort (`LAUNCH_COHORT = "first-20"`) pays a
  flat **£10** in exchange for a video review, and the paid cohort (`PAID_COHORT = "test-2"`)
  pays the published bands — **£49** below a £999 claim, **£99** at or above.
  `isBillingEligible` admits those two and refuses everything else, NULL included; the launch
  cohort is admitted only while `INTRODUCTORY_PRICING_ACTIVE` holds, which is the one-line way
  back to a free first-20. ⚠️ **"First-20 can never be charged" was true until 19 Aug 2026 and
  is not any more** — Rich priced that cohort rather than exempting it. The refund-guarantee /
  money-back mechanic is deliberately **not built** (refunds are manual in the Stripe
  dashboard).
- **UI** — [shadcn/ui](https://ui.shadcn.com) primitives in [`components/ui/`](components/ui/),
  themed to a single amber brand hue. Add components with `npx shadcn add <name>`.

_For full code layout, conventions, and the design system, see the dev guide:
[CLAUDE.md](CLAUDE.md)._

### Commands

```sh
npm run dev                # local dev server
npm test                   # engine unit tests (vitest)
npm run test:watch         # vitest in watch mode
npm run typecheck          # tsc --noEmit
npm run build              # next build (Turbopack; pages render at request time, not prebuilt)
npm run lint               # biome check . (Biome; replaced ESLint in #105. `next lint` removed in Next 16)
npm run preview            # build + run on the Cloudflare Workers runtime locally
npm run deploy:staging     # build + deploy to staging.quibo.co.uk (test Supabase)
npm run deploy:production  # build + deploy to quibo.co.uk (live Supabase)
```

> Before opening a PR, run `npm test`, `npm run typecheck`, and `npm run build`. If you touched
> anything affecting the Cloudflare runtime (bindings, config, server code), also run
> `npm run preview`.

### Deployment & Environments

Production (`quibo.co.uk`, `main`) and staging (`staging.quibo.co.uk`, `develop`) run on
Cloudflare Workers with Supabase for lead storage (live vs test projects). Full setup —
domains, secrets, schema migrations, deploy steps — is in
[docs/deployment.md](docs/deployment.md).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- ROADMAP -->
## Roadmap

- [x] Aaron signs off the engine figures in `config/tax-rates.ts` (done for 2025/26); `RATES_SIGNED_OFF` in `config/trade-rates.ts` and `HMRC_BOXES_SIGNED_OFF` in `config/hmrc-boxes.ts` are both flipped `true`
- [x] Flip `BILLING_ENABLED` in [`config/billing.ts`](config/billing.ts) with real Stripe keys wired, and mount the payment kit (`CardMandateForm`) into a cohort-aware flow — done 13 Aug 2026
- [ ] Set `CUSTOMER_DASHBOARD_ENABLED` in production — the second half of billing go-live, since the mandate form cannot render without it (and it is what makes Stripe a live sub-processor: see the note in [`config/subprocessors.ts`](config/subprocessors.ts))
- [ ] Real `Tracker` implementation wired in
- [ ] Supabase URLs filled in `wrangler.jsonc`; service-role secrets set; migrations pushed to both projects (see [docs/deployment.md](docs/deployment.md))
- [x] Bank-feed aggregator chosen — **Plaid**, as a data recipient, after TrueLayer declined (see [docs/bank-feed-aggregator.md](docs/bank-feed-aggregator.md)). TrueLayer's implementation is kept as a working fallback
- [x] Plaid connect flow proven against the sandbox (`npm run probe:plaid`, green 2026-07-29 — see [docs/bank-feed-plaid-sandbox-proof.md](docs/bank-feed-plaid-sandbox-proof.md))
- [ ] Get a written per-bank transaction-history table from Plaid — the sandbox returned ~1 month against a 730-day request and **cannot** tell us whether real banks return the ~21 months a late-filed claim needs
- [ ] File the aggregator application with Plaid (answers ready in [docs/bank-feed-application-pack.md](docs/bank-feed-application-pack.md)), then flip `BANK_FEED_ENABLED` — the marketing copy already promises this feature

See the [open issues](https://github.com/move37-fun/quibo-app/issues) for a full list of
proposed features (and known issues).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTRIBUTING -->
## Contributing

Branching model: `main` (production) / `develop` (default integration). Feature branches off
`develop` (`feature/...`); open PRs into `develop`. Promote `develop → main` to release. The
repo uses a **merge-commit** policy (`--no-ff`).

1. Branch off `develop` (`git checkout -b feature/AmazingFeature develop`)
2. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
3. Push to the branch (`git push origin feature/AmazingFeature`)
4. Open a Pull Request into `develop`
5. Keep `npm test`, `npm run typecheck`, and `npm run build` green

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- LICENSE -->
## License

Proprietary — © Move37. All rights reserved. Not licensed for redistribution.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTACT -->
## Contact

Move37 — gabriel@move37.fun

Project Link: [https://github.com/move37-fun/quibo-app](https://github.com/move37-fun/quibo-app)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- ACKNOWLEDGMENTS -->
## Acknowledgments

* [Best-README-Template](https://github.com/othneildrew/Best-README-Template)
* [OpenNext for Cloudflare](https://opennext.js.org/cloudflare)
* [Material Theme Builder](https://m3.material.io/theme-builder) (brand palette)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
[contributors-shield]: https://img.shields.io/github/contributors/move37-fun/quibo-app.svg?style=for-the-badge
[contributors-url]: https://github.com/move37-fun/quibo-app/graphs/contributors
[forks-shield]: https://img.shields.io/github/forks/move37-fun/quibo-app.svg?style=for-the-badge
[forks-url]: https://github.com/move37-fun/quibo-app/network/members
[stars-shield]: https://img.shields.io/github/stars/move37-fun/quibo-app.svg?style=for-the-badge
[stars-url]: https://github.com/move37-fun/quibo-app/stargazers
[issues-shield]: https://img.shields.io/github/issues/move37-fun/quibo-app.svg?style=for-the-badge
[issues-url]: https://github.com/move37-fun/quibo-app/issues
[license-shield]: https://img.shields.io/badge/license-proprietary-red.svg?style=for-the-badge
[license-url]: #license
<!-- Shields.io badges. A comprehensive list: https://github.com/inttter/md-badges -->
[Next.js]: https://img.shields.io/badge/next.js-000000?style=for-the-badge&logo=nextdotjs&logoColor=white
[Next-url]: https://nextjs.org/
[React.js]: https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB
[React-url]: https://react.dev/
[TypeScript.com]: https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white
[TypeScript-url]: https://www.typescriptlang.org/
[Tailwind.com]: https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white
[Tailwind-url]: https://tailwindcss.com/
[Cloudflare.com]: https://img.shields.io/badge/Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white
[Cloudflare-url]: https://workers.cloudflare.com/
[Supabase.com]: https://img.shields.io/badge/Supabase-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white
[Supabase-url]: https://supabase.com/
[Vitest.com]: https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white
[Vitest-url]: https://vitest.dev/
