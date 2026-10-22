# Statement AI admission and spend control

## Purpose

Keep healthy bank and credit-card work moving through surges without a global
step-count stop. Bound concurrent model sends and rolling 24-hour financial
exposure across Workers, while retaining the per-lead 87-step and per-batch
29-step runaway guards. Extend to CIS only after bank/card is verified in
production. All test sends use synthetic documents.

## Chosen approach

PostgreSQL is the admission authority because it already holds document
identity, request evidence, and the cost ledger. Cloudflare Queue transports
work while a database recovery row records when it is due. A transaction-scoped lock
serializes admission. A prepared reservation gets one of four AI slots and a
conservative maximum cost before a claim or model send. The reservation is
marked transmitted immediately before the SDK's physical HTTP attempt. A
prepared reservation is canceled after a no-send refusal or can expire after a crash; a transmitted reservation with no
confirmed result is financially counted at its maximum and its document is
held for audited staff review. A late response may finalize its own reservation
but never release another request's slot.

The reviewed circuit breaker is USD 100 per rolling 24 hours for controlled
live requests. This is an initial operational choice, not a claim that
historical usage is covered. Each request reserves at least the maximum
possible Opus 5 standard/global price at its configured output ceiling and
one million input tokens, using the more expensive one-hour cache-write input
rate. No server tools or premium speed are permitted. A change in model,
pricing profile, context size, or token ceiling fails closed until the reserve
is reviewed. Known usage replaces the reserve with actual quoted cost;
unknown, unpriced, and in-flight outcomes retain the full reserve for the
window. Budget windows are based on database time and use integer nanodollars.

Capacity exhaustion yields a durable `waiting_capacity` state, with a due time
and automatic recheck; it is not a processing failure and consumes no pipeline
claim. Budget exhaustion or provider circuit opens a durable timed `budget_hold`
or `provider_hold`. The fixed reviewed ceiling is rechecked every five minutes;
work resumes once recorded spend leaves the rolling window. Staff can see the reason and the recorded costs. Customers see
plain-language waiting or hold states, without raw provider details. A
database-keyed alert throttle allows at most one staff SMS per hold reason per
24 hours, and records failed or unknown send attempts without a retry loop.

The existing fingerprint guard, prompt pinning, ownership checks, immutable
ledger, reconciliation, duplicate-delivery checks, deadline and processing
holds remain. An uncertain transmission is never automatically resent. Staff
may release a hold only through the existing audited resolution and explicit
retry permit. Categorization gets the same spend and concurrency admission and
must not automatically resend an uncertain attempt. A staff reason in the
append-only audit log approves one category retry, and the database binds that
approval to one physical request.

## Why not simpler alternatives

Cloudflare consumer `max_concurrency` cannot cover admin and legacy HTTP calls
or reserve budget atomically. A Durable Object adds a new consistency boundary
beside PostgreSQL; coordinating it with request evidence would create a second
crash window. PostgreSQL provides one transaction for identity, budget and
capacity, while Queue provides transport and delayed delivery.

## Rollout

1. Add additive schema, reservation functions, projections and tests behind a
   bank/card-only gate. Prove old CIS behavior unchanged. Keep the 900-step
   stop until the new path passes staging with a delayed synthetic response and
   a burst larger than four slots.
2. On staging, inspect the actual Worker version, Queue bindings, flags and
   applied migrations; run the synthetic rehearsal and check customer/staff
   screens in Edge at desktop and mobile widths. Inspect Queue age, throughput,
   holds and ledger costs. Enable the new path, then remove the 900 stop.
3. Promote bank/card in a separate production PR/deployment, including the
   production Queue consumer if still absent. Verify migrations and Worker
   version, then monitor the same metrics before starting CIS.
4. Add CIS-specific admission and projections behind a separate gate. Verify
   independently on staging, then deploy production separately. Never enable
   both families in one rollout.

If Queue publication fails, the database due row survives and the sweep
re-enqueues it. A capacity wait does not count toward the 30-minute failed
dispatch cutoff. Scan pagination must cover backlogs beyond the former
1,000-claim tripwire. Circuit holds clear only when the provider cool-down or
rolling spend window allows a new reservation.

## Verification

Migration tests use isolated PGlite for SQL behavior and separate staging PostgreSQL clients for concurrent admissions,
crashes, stale/late finishers, budget boundaries, unknown usage and duplicate
delivery. Unit and integration tests cover provider errors, no second send,
automatic drain and unchanged CIS behavior. Run the full suite, lint,
typecheck, Next build and Cloudflare preview. Staging uses synthetic files only.
