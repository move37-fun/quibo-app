# Authorise code enablement

`AUTHORIZE_CODE_REQUIRED` protects the token journey's authorise-and-charge
request with a one-time SMS code. It defaults closed: an unset value is `false`.
The session journey remains protected by its authenticated session and customer
MFA rules.

## Blocking prerequisite

Twilio must permit outbound SMS to the United Kingdom for the account and sender
used by the target environment. A configured sender and a successful API response
do not prove delivery. The required proof is a real UK handset receiving a real
authorise code sent from that environment.

Do not enable the flag before that proof. A mandatory code without working UK SMS
would lock every token customer out of the step that authorises their return and
charges their saved card.

## Enablement order

1. Enable United Kingdom SMS geo-permission in Twilio for the account used by
   staging.
2. From staging, request an authorise code for a test lead whose mobile is a real
   UK handset. Confirm that the handset receives the message and that the code
   expires and enforces the attempt limit.
3. Set `AUTHORIZE_CODE_REQUIRED` to `"true"` under `env.preview.vars` in
   `wrangler.jsonc`, deploy staging, and confirm the deployed environment reports
   the expected version.
4. Walk the token close end to end: save a test card, request and enter the code,
   handle a second-check prompt if present, authorise, confirm the test charge,
   confirm the SMS receipt, complete the declaration and identity form, and
   download the clean return.
5. Repeat the UK-handset delivery proof against production's Twilio account and
   sender. Only then set the production environment's flag to `"true"` and deploy
   production.

## Rollback

Set `AUTHORIZE_CODE_REQUIRED` back to `"false"` in the affected environment and
redeploy. This removes the mandatory token code without changing recorded
authorisations, payments, or customer MFA. Receipt delivery remains best-effort
and does not control the authorisation response.

## Evidence to retain

Record the environment, deployment version, time, destination's masked final four
digits, successful receipt time, and the completed close walkthrough. Do not put
the plaintext code, full mobile number, Twilio credentials, or upload token in the
record.
