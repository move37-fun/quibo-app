# Search Testing

This document describes the layered search testing approach for geocoding quality and performance regression detection.

## Required in PR CI

- `npm test -- geocoding.test.ts search-golden-cases.test.ts`
- `npm run type-check`
- `npm run lint`
- `npm run test:search:perf:smoke`

These checks are deterministic and use mocked payloads to avoid flaky network failures.

## Golden Cases

Golden cases live in `src/__tests__/fixtures/search-golden-cases.json`.

Each case defines:

- query
- optional bias
- mocked Nominatim payload
- assertions (`minResults`, `firstResultPlaceId`, `mustContainDisplayNameIncludes`)

Use golden cases to protect known tricky queries (abbreviations, diacritics, multilingual tokens).

## Performance Smoke

`npm run test:search:perf:smoke` runs `scripts/search-perf-smoke.mjs` and prints JSON metrics:

- `elapsedMs`
- `requestCount`
- `resultCount`

This is a smoke signal for performance trend changes under stable mocked inputs.

## Optional Live Snapshots (Manual/Nightly)

`npm run test:search:live` runs `scripts/search-live-snapshot.mjs`.

This queries live Nominatim and writes normalized snapshots under `docs/testing/search-snapshots/`.

Notes:

- Do not make live snapshots a required PR gate.
- Use them for manual investigation or scheduled monitoring.
