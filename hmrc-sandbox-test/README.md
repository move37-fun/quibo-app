# hmrc-sandbox-test

Throwaway smoke test for the HMRC **sandbox** APIs (`test-api.service.hmrc.gov.uk`).
De-risking only — **not** wired into `quibo-app`, delete when done.

## What it does

Runs three steps in sequence (each labelled, each in its own try/catch):

1. **`helloWorld()`** — `GET /hello/world` (no auth). Connectivity check.
2. **`getAppToken()`** — `POST /oauth/token` client-credentials grant → application-restricted token.
3. **`createTestUser()`** — `POST /create-test-user/individuals` → sandbox test user + credentials.

The client secret and the access token are **never** printed.

## Setup

```bash
cd hmrc-sandbox-test
npm install
```

`.env` is pre-filled with the client id and base URL — **add `HMRC_CLIENT_SECRET`**.
(`.env.example` is the blank template; both `.env` and `node_modules/` are gitignored.)

## Two blanks to fill before steps 2/3 work

At the top of [`smoke-test.ts`](smoke-test.ts), confirm against the
[HMRC test-user docs](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/api-platform-test-user)
and fill in:

- **`OAUTH_SCOPE`** — the OAuth scope for the app-restricted token (currently empty; step 2 errors until set).
- **`TEST_USER_SERVICE_NAMES`** / **`buildCreateTestUserBody()`** — the enrolment `serviceNames` and body schema.

Both are marked `TODO(confirm)` — these are deliberately left blank rather than guessed.

`API_VERSION` (the `Accept: application/vnd.hmrc.<VERSION>+json` version) is also a constant up top — bump as needed.

## Run

```bash
npm start
```
