# Move Supabase Auth mail to Mailgun

Quibo's magic links, signup confirmations, invitations, email changes and
reauthentication codes are sent by **Supabase Auth through custom SMTP**. The
Next.js app does not send these messages itself. Keep the existing Supabase
email templates in `supabase/email-templates/`; only the SMTP transport changes.
This migration is complete only after a real staging and production sign-in link
arrives and opens successfully.

## 1. Create the Mailgun account and sending domain

1. Open [Mailgun](https://www.mailgun.com/pricing/) and create a **Free** account.
   The current Free allowance is 100 messages per day, shared across staging and
   production when they use the same account. It permits one custom sending
   domain. Check the live plan page before relying on those limits.
2. Choose the **EU region** for the domain, then add `auth.quibo.co.uk` under
   **Sending → Domains → Add New Domain**. The domain's region determines the
   SMTP host; it cannot be changed in place later.
3. At the DNS host for `quibo.co.uk`, add the **exact SPF and DKIM records
   Mailgun displays for `auth.quibo.co.uk`**. Add its EU-region MX records for
   that subdomain if shown, to avoid sender-verification bounces. Use DNS-only
   records if the DNS host offers proxying. Do not replace the apex
   `quibo.co.uk` MX or SPF records: they serve the existing mailbox. Mailgun's
   tracking CNAME is unnecessary for these auth messages.
4. In Mailgun, wait until the domain shows **Verified**. In its **Tracking
   Settings**, turn **click tracking off**. It rewrites one-use magic-link URLs.
   Leave it off for this sending domain.
5. Under **Sending → Domain Settings → SMTP Credentials**, create or reveal a
   domain-specific SMTP login and password. Save them in a password manager,
   not in Git, chat or `.dev.vars`. An API key is not the SMTP password.
6. Use `hello@quibo.co.uk` as Supabase's sender address if the domain's DMARC
   policy allows relaxed alignment. Mailgun documents that a verified
   subdomain can send with the root domain in `From` when alignment is relaxed.
   Confirm SPF, DKIM and DMARC in the received message headers during testing.
   If the policy is strict, use an address at `auth.quibo.co.uk` and arrange
   replies to reach the Quibo inbox before switching production.

Mailgun's [domain verification guide](https://help.mailgun.com/hc/en-us/articles/32884702360603-Domain-Verification-Setup-Guide),
[SMTP guide](https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-smtp),
[regional endpoints](https://documentation.mailgun.com/docs/mailgun/api-reference/api-overview),
and [click tracking guide](https://documentation.mailgun.com/docs/mailgun/user-manual/tracking-messages/tracking-clicks)
are the source for these settings. Copy DNS values from the Mailgun dashboard,
because DKIM values are unique to the account.

## 2. Switch staging first

In the [quibo-test Supabase project](https://supabase.com/dashboard/project/jrfyfzmvrepjnlefimwm),
open **Authentication → Emails → SMTP Settings**. Keep **Custom SMTP** enabled
and replace the existing SendGrid fields with:

| Field | Value |
| --- | --- |
| Sender email | `hello@quibo.co.uk` (subject to the alignment check above) |
| Sender name | `Quibo` |
| Host | `smtp.eu.mailgun.org` |
| Port | `587` (STARTTLS) |
| Username | Mailgun **SMTP credential login** for `auth.quibo.co.uk` |
| Password | Mailgun **SMTP credential password** |

Leave the branded Supabase templates, email confirmation setting and Auth rate
limits as they are. Do **not** disable Custom SMTP to remove SendGrid: doing so
switches to Supabase's restricted default mailer and may reset templates. If the
Mailgun domain was created in the US region instead, use `smtp.mailgun.org`.
As checked on 28 September 2026, staging allows 30 Auth emails/hour and
production allows 100/hour. These are Supabase limits; neither increases
Mailgun Free's shared 100/day allowance.

There is also a repo command for the same partial Supabase config update. It
changes only the six SMTP fields above, reads the Supabase PAT from `.dev.vars`
or the process environment, and never prints the password. Supply Mailgun
values through your shell's secret manager or a private terminal session:

```sh
npm run configure:mailgun-smtp -- --test --status
# Set MAILGUN_REGION=eu, MAILGUN_FROM_EMAIL, MAILGUN_SMTP_USER and
# MAILGUN_SMTP_PASSWORD in the process environment without committing them.
npm run configure:mailgun-smtp -- --test --apply
```

The command requires `SUPABASE_ACCESS_TOKEN` and refuses an active Send Email
Auth Hook. Its follow-up read verifies the SMTP fields, hourly rate and magic
link template were preserved. The Supabase dashboard is equally valid and is
the simplest way to enter the credential without exposing it to a terminal.

## 3. Test the real sign-in path

1. In your own browser, request a link at `https://staging.quibo.co.uk/login`
   for an existing admin account, allowing for Supabase's resend cooldown.
2. Check Mailgun logs for an accepted/delivered message and check the inbox,
   including junk. Open the **original Supabase link** and verify that it lands
   in the staging admin area. Open it in the **same browser and device** that
   requested it: the PKCE verifier is stored there, so a link requested from
   another browser (including an automated test) cannot complete sign-in.
   The email must not contain a Mailgun tracking URL.
3. Check Supabase **Authentication → Logs** if the request fails. A 500 with an
   SMTP error means the transport or account setup is still wrong; a 429 means
   the project's Auth send limit was reached. A Mailgun daily quota failure is
   separate from Supabase's hourly limit.
4. Test one customer address as well if customer sign-in is enabled on staging.

## 4. Switch production after staging passes

Update Quibo's recipient disclosure in `config/subprocessors.ts` and deploy it
before production auth mail starts going to Mailgun. The disclosure names
**Mailgun Technologies, Inc.**, which [Sinch's privacy notice](https://sinch.com/legal/privacy-notice/)
identifies as its US-based Mailgun company processing EU and UK personal data.
The [Sinch Email terms](https://www.mailgun.com/legal/terms/) incorporate the
[Sinch DPA](https://sinch.com/legal/terms-and-conditions/other-sinch-terms-conditions/data-processing-agreement/),
which names the SCCs and UK Addendum. The generic terms say the **contracting**
entity is specified in the account's Service Order; that is separate evidence
to record when available and must not be guessed from the Mailgun brand.
The domain is in Mailgun's EU region, which is the basis for the message-data
location stated in the disclosure.

In the [quibo-live Supabase project](https://supabase.com/dashboard/project/symmsokstcriudmhjdna),
apply the **same SMTP fields** in the dashboard, or run:

```sh
npm run configure:mailgun-smtp -- --live --status
npm run configure:mailgun-smtp -- --live --apply
```

Request and use a real production magic link. Confirm delivery and callback,
then monitor both Mailgun logs and Supabase Auth logs. The Mailgun Free daily
quota is shared by all projects using that account, regardless of each
project's Supabase hourly rate. If the service grows beyond 100 auth messages
per day, move to a paid Mailgun plan or another transport before the quota
blocks sign-ins.

[Supabase's custom SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp)
documents the dashboard and Management API settings, and its
[production checklist](https://supabase.com/docs/guides/deployment/going-into-prod)
explains the magic-link tracking risk.
