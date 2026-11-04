# Admin chat review fixtures

## Intent

Make the real admin inbox useful for local and staging design review. Both already read
the same quibo-test database, which currently has only one conversation. The fixtures
must be repeatable and removable without contacting customers.

## Approach

Attach synthetic messages to twelve leads from the existing tagged case-study cohort.
This exercises the production inbox query, conversation list, thread and lead Messages
tab in both environments. A local-only preview would avoid shared database writes but
would miss those real data paths. Copying customer messages would create unnecessary
privacy exposure.

## Safeguards

- The command accepts only the exact quibo-test project and validates each lead's tag,
  `example.com` address and reserved 07700 900xxx mobile.
- Message IDs have a dedicated prefix. Upsert makes reruns idempotent; cleanup selects
  only that prefix. The script never invokes a messaging provider.
- Include recent, closed, handled, failed and SMS states so the same fixtures cover the
  chat controls under review.
- The local fast-refresh server remains connected to quibo-test. Screenshots use only
  synthetic conversations, and the command does not change production configuration.

## Verification

Unit-test fixture generation and safety checks. Run dry-run, seed twice, confirm the
message count is stable, inspect the inbox in Edge, exercise cleanup, then reseed for
ongoing review.
