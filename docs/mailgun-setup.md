# Mailgun Setup Guide for Quibo

This guide walks you through sending Supabase auth emails (email verification and password reset) via Mailgun. No app code changes are required—Supabase continues to generate the links; Mailgun delivers the emails.

---

## Step 1: Create a Mailgun account

1. Go to [mailgun.com](https://mailgun.com) and sign up.
2. Verify your email and complete account setup.
3. Choose a region (e.g. US or EU) when prompted.

---

## Step 2: Add and verify a sending domain

### Option A: Use Mailgun sandbox (quick testing)

- Mailgun provides a **sandbox domain** (e.g. `sandboxXXXX.mailgun.org`).
- You can send only to **authorized recipients** you add in the dashboard.
- Good for development; not for production (limited recipients, sandbox in "From" address).

**To use sandbox:**

1. In Mailgun: **Sending** → **Domains**.
2. Note your sandbox domain.
3. Go to **Sending** → **Domain settings** (or the sandbox domain) → **Authorized recipients** and add the email addresses you want to test with (e.g. your own email).

### Option B: Your own domain (production)

1. In Mailgun: **Sending** → **Domains** → **Add New Domain**.
2. Enter your domain (e.g. `quibo.co.uk` or `mail.quibo.co.uk`).
3. Mailgun will show **DNS records** (SPF, DKIM, etc.). Add these to your domain's DNS at your registrar or DNS provider.
4. Wait for verification (often a few minutes; can take up to 48 hours).
5. Once the domain shows as verified, you can send from addresses like `noreply@yourdomain.com`.

---

## Step 3: Get Mailgun SMTP credentials

1. In Mailgun, go to **Sending** → **Domain settings** (select your sandbox domain or your verified domain).
2. Open the **SMTP credentials** section.
3. Note:
   - **SMTP host**: `smtp.mailgun.org`
   - **Port**: `587` (recommended) or `465`
   - **Username**: shown in the dashboard (often like `postmaster@your-domain.mailgun.org` for sandbox, or your custom username)
   - **Password**: use the password shown there (you may need to reset/regenerate if you don't have it)

If you don't see a password, use **Reset SMTP password** in that section and copy the new one.

---

## Step 4: Configure Supabase to use Mailgun SMTP

1. Open your [Supabase Dashboard](https://supabase.com/dashboard) and select your project.
2. Go to **Authentication** → **Settings** (or **Project Settings** → **Auth**).
3. Find **SMTP Settings** (under "Auth" or "Email").
4. Enable **Custom SMTP** (toggle on).
5. Fill in the form:

   | Field              | Value |
   |--------------------|--------|
   | **Host**           | `smtp.mailgun.org` |
   | **Port**           | `587` |
   | **Username**       | Your Mailgun SMTP username (from Step 3) |
   | **Password**       | Your Mailgun SMTP password |
   | **Sender email**   | An address from your Mailgun domain (e.g. `noreply@sandboxXXX.mailgun.org` for sandbox, or `noreply@yourdomain.com` for your domain) |
   | **Sender name**    | e.g. `Quibo` |
   | **Enable secure email** | Yes (use TLS) |

6. Save the settings.

---

## Step 5: Test SMTP from Supabase

1. In the same **SMTP Settings** page in Supabase, use the **Send test email** (or **Test**) button.
2. Enter your own email address and send.
3. Check your inbox (and spam folder). If the test arrives, SMTP is working.

**If the test fails:**

- Double-check username and password (no extra spaces).
- Ensure **Sender email** is an address that Mailgun is allowed to send from (sandbox or verified domain).
- For sandbox, ensure the recipient is in **Authorized recipients**.
- Try port `465` if `587` is blocked.

---

## Step 6: Verify redirect URLs in Supabase

So that "Confirm email" and "Reset password" links open your app correctly:

1. In Supabase: **Authentication** → **URL Configuration**.
2. Ensure these **Redirect URLs** are listed:
   - `quiboapp://auth/verify-email`
   - `quiboapp://auth/verify-email?context=confirm`
   - `quiboapp://reset-password`
   - `https://quibo.co.uk/verify-email` (web)
   - `https://quibo.co.uk/reset-password` (web)
3. Set **Site URL** to your app's main URL (e.g. `https://quibo.co.uk`).

The app already uses these redirects; no code change needed.

---

## Step 7: Test the full flows in the app

### Email verification

1. In the app, sign up with a **new** email address (or one you added as authorized in Mailgun sandbox).
2. Check that the verification email arrives (from your Mailgun sender).
3. Open the link in the email; the app should open and mark the email as verified.

### Password reset

1. In the app, go to sign-in and tap **Forgot Password?**
2. Enter your email and submit.
3. Check that the password reset email arrives from Mailgun.
4. Open the link; the app should open on the reset-password screen. Set a new password and confirm it works.

---

## Step 8 (Optional): Customize email templates in Supabase

To change the wording or branding of the emails (still sent via Mailgun):

1. In Supabase: **Authentication** → **Email Templates**.
2. Edit **Confirm signup** and/or **Reset Password**.
3. Use the provided variables, for example:
   - `{{ .ConfirmationURL }}` — the link the user must click
   - Other template variables are documented in the Supabase template editor.
4. Save. The next emails sent will use the new content; delivery still goes through Mailgun.

---

## Checklist summary

- [ ] Mailgun account created
- [ ] Sending domain set up (sandbox or your own verified domain)
- [ ] SMTP credentials copied from Mailgun
- [ ] Supabase Custom SMTP enabled and filled with Mailgun host, port, username, password, sender email/name
- [ ] Supabase test email sent and received
- [ ] Redirect URLs include `quiboapp://auth/verify-email` and `quiboapp://reset-password`
- [ ] App sign-up → verification email received and link works
- [ ] App forgot password → reset email received and link works

---

## Troubleshooting

| Issue | What to check |
|-------|----------------|
| **SMTP auth failed** | Username/password correct; no trailing spaces. For sandbox, use the full SMTP username from Mailgun. |
| **Test email not received** | Spam folder; sender email must be from your Mailgun domain; for sandbox, recipient must be in Authorized recipients. |
| **Links open wrong URL** | Supabase URL Configuration: redirect URLs and Site URL must match how your app is opened (e.g. `quiboapp://` for the app). |
| **Emails still from Supabase** | Ensure Custom SMTP is **enabled** and **saved** in Supabase; try sending another test email. |

For more on SMTP and other providers, see [Email Verification Setup](./email-verification-setup.md).
