# hmrc-sandbox-test

De-risking script for **HMRC MTD ITSA sandbox access** (`test-api.service.hmrc.gov.uk`).
Standalone: it has its own `package.json`, is **not** wired into `quibo-app`, and adds no
HMRC dependency to the app. Delete it when the real integration lands.

It exists to answer one question — **can we read a subcontractor's data out of MTD ITSA?** —
and, crucially, to tell apart the two failure modes that look alike:

| Looks like | Actually means |
| --- | --- |
| `403 RESOURCE_FORBIDDEN` | The application is **not subscribed** to the API in the Developer Hub |
| `404 MATCHING_RESOURCE_NOT_FOUND` *with* `X-CorrelationId` | The MTD service answered "**no data** for this taxpayer" — access is **proven** |
| `404 MATCHING_RESOURCE_NOT_FOUND` *without* `X-CorrelationId` | The **gateway**: most likely *also* not subscribed (no route exists for it); failing that, a wrong path or `Accept` version |

Mistaking the first for the second is how you lose a week.

Note the first and third rows can both mean "not subscribed" — HMRC's reference guide
documents 403 `RESOURCE_FORBIDDEN` as "the OAuth token's application is not subscribed to
the API", but an unsubscribed API can also simply have no gateway route. The verdict prints
the subscription remediation for **both**, so a subscription problem never gets reported as
a URL problem. Which one you actually get here is unconfirmed until a real run.

## Status

| | |
| --- | --- |
| Steps [1]–[3] — connectivity, application token, create test user | **Proven** against the live sandbox (29 Jun 2026; re-verified 27 Jul 2026 after the refactor) |
| Steps [4]–[10] — user-restricted OAuth, fraud-prevention headers, MTD ITSA calls | **Written, not yet proven** — blocked on the portal prerequisites below |

As of 27 Jul 2026 the sandbox application is subscribed to **Test Fraud Prevention Headers**
(the validator returns 200), but the **redirect URI is not registered** — `/oauth/authorize`
answers `{"error":"invalid_request","error_description":"redirect_uri is invalid"}`.

## Portal prerequisites — do these first

Steps [4]–[10] **cannot** pass until these are done. Open
<https://developer.service.hmrc.gov.uk/developer/applications> → the **sandbox application
whose client_id is in `.env`**.

**1. Subscribe to these APIs** (sandbox subscriptions are self-service and immediate — only
production ones need approval):

- **Business Details (MTD) v2.0** — note **v2.0**; v1.0 and v3.0 both 404
- **CIS Deductions (MTD) v3.0** — the actual target
- **Test Fraud Prevention Headers v1.0** — ✅ already on

**2. Register the redirect URI**, exactly: `http://localhost:8610/callback`

If the portal rejects the path component, register `http://localhost:8610` instead and set
`HMRC_REDIRECT_PATH=/` in `.env`. The URI must match **byte for byte** in three places —
the portal, `/oauth/authorize`, and the token exchange — and a mismatch surfaces only as an
opaque OAuth error.

**3. Confirm** the `HMRC_CLIENT_SECRET` in `.env` belongs to *that same* application. A
secret from a different app returns `403 RESOURCE_FORBIDDEN`, which is indistinguishable
from "not subscribed".

### Verifying step 2 without a browser

```bash
curl -s "https://test-api.service.hmrc.gov.uk/oauth/authorize?response_type=code\
&client_id=$HMRC_CLIENT_ID&scope=read:self-assessment&state=probe\
&redirect_uri=http://localhost:8610/callback" -L
```

`{"error":"invalid_request","error_description":"redirect_uri is invalid"}` means it is still
unregistered. Once registered you get the HMRC sign-in page instead.

## Setup

```bash
cd hmrc-sandbox-test
npm install
cp .env.example .env    # then fill in HMRC_CLIENT_ID and HMRC_CLIENT_SECRET
```

`.env`, `node_modules/` and `.hmrc-session.json` are gitignored.

## Run

```bash
npm start              # full run; opens a browser on the first run of a session
npm run fresh          # discard the cached test user and tokens first
npm start -- --no-fph  # send NO fraud-prevention headers, to see whether sandbox cares
```

Exit code is `0` only when MTD ITSA access is proven, so it works as a check without reading
the transcript.

## What each step proves

| Step | Call | Proves |
| --- | --- | --- |
| 1 | `GET /hello/world` | Connectivity; no auth |
| 2 | `POST /oauth/token` (client_credentials) | **Application**-restricted token |
| 3 | `POST /create-test-user/individuals` | A test user with NINO, SA UTR and MTD-IT ID |
| 4 | `/oauth/authorize` → code → token | **User**-restricted token — what MTD ITSA requires |
| 5 | Build the `Gov-*` header set (15 by default, 16 with `HMRC_FPH_FAKE_MFA=1`) | Format compliance (**not** authenticity — see below) |
| 6 | `GET /test/fraud-prevention-headers/validate` | HMRC's own verdict on the header set |
| 7 | `GET /individuals/business/details/{nino}/list` | Business Details subscribed, user token accepted |
| 8 | `GET /individuals/deductions/cis/{nino}/current-position/{taxYear}/all` | **The target.** The default sandbox scenario returns canned success data |
| 9a | Same, with `Gov-Test-Scenario: NOT_FOUND` | A *service* 404 **does** carry `X-CorrelationId` |
| 9b | A deliberately bogus path | A *gateway* 404 does **not** carry it |
| 10 | `…/cis-deductions-mtd/validation-feedback` | Per-header feedback on the calls actually made |
| 11 | Verdict | `ACCESS: PROVEN` / `NOT PROVEN` + the specific remediation |

**Why both halves of step [9].** `classify()` reads "404 **with** `X-CorrelationId`" as
"no data, access proven". 9a alone only shows the header is *present* on a service 404 — it
says nothing about whether the gateway also sends it, which is the half that makes the rule
discriminating. 9b supplies it. The verdict only demands the discriminator when a result
actually leans on it: if steps [7] and [8] both return 200, access is proven regardless.

The two [9] controls are **diagnostics, not access tests** — an unsupported sandbox scenario
reports as inconclusive and cannot turn a genuine 200 into `NOT PROVEN`.

## Fraud-prevention headers — honesty notice

Sending these is a **legal requirement** on every MTD IT call, and HMRC audits their
**authenticity**, not just their shape, when granting production credentials.

A CLI has no end user, no browser session of its own and no server tier, so several values
**cannot be produced honestly here**. Rather than emit plausible fakes silently, every header
carries a `provenance` field (`browser` / `server` / `synthetic`), the run prints a provenance
table, and each fabricated value is marked at its construction site:

```bash
grep -rn SYNTHETIC lib/fraud-headers.ts   # the complete list of things this module invents
```

The genuine ones come from the OAuth redirect, which drives a **real browser** into our own
loopback server — the production `WEB_APP_VIA_SERVER` topology in miniature. That makes the
user agent, screen geometry, window size and timezone real measurements.

**A `VALID_HEADERS` verdict means the format is right. It does not mean the values are true.**
Do not lift this module into production without replacing every synthetic value with a real
measurement — notably `Gov-Client-Public-IP` (must be the end user's IP, e.g.
`CF-Connecting-IP` on Workers, not the server's own) and `Gov-Vendor-Public-IP` (must differ
from the client IP).

## Session cache

`.hmrc-session.json` (mode `0600`, gitignored) holds the test user, its password, the OAuth
tokens and a stable device id, so run 1 is interactive and later runs are not. Discarded when:

- `--fresh` / `HMRC_FRESH=1`
- the file is unreadable or has an old `version`
- `HMRC_BASE_URL` or the client-id fingerprint changed (different application)
- the test user is older than `HMRC_TEST_USER_MAX_AGE_DAYS` (default 7)

An expired **access** token does not discard the test user — it refreshes, and only a hard
refresh failure forces another sign-in.

## Known unknowns

- The `X-CorrelationId`-absence rule for gateway 404s is **inferred**, not documented — which
  is why step [9b] measures it every run rather than trusting it. If 9b reports
  `INCONCLUSIVE`, any `PASS_NO_DATA` result is untrustworthy and the verdict says so.
- Whether an unsubscribed API returns 403 `RESOURCE_FORBIDDEN` or a gateway 404 is
  unconfirmed; the verdict offers the subscription fix for both.
- Whether the portal accepts a `/callback` path on the redirect URI. `HMRC_REDIRECT_PATH`
  makes it a one-line fix if not.
- Whether sandbox MTD IT endpoints reject calls with missing fraud-prevention headers.
  `--no-fph` answers it.
- `Gov-Client-Multi-Factor` is omitted by default — no MFA exists in this flow. Set
  `HMRC_FPH_FAKE_MFA=1` if the validator reports it as required.
- HMRC deletes test users after **3 months of inactivity**; the 7-day cache TTL is a
  conservative choice of ours, not their rule.

## Scope

Collection of evidence, nothing more. There is no production integration here, no agent
authorisation, and nothing that writes to HMRC. Production credentials are a separate,
long-lead exercise: create a production application, email the sandbox application ID to
`SDSTeam@hmrc.gov.uk`, and complete the Production Approvals Checklist — which requires
evidence of *authentic* fraud-prevention headers, which the synthetic values here explicitly
are not.
