# Email Verification Setup Guide

This guide explains how to configure email verification for the Wandr app, how to test it, and how to move to a custom email provider (e.g. Mailgun) later without changing app code.

## Quick outline: default Supabase email (no custom domain)

1. **Supabase Dashboard**
   - **Authentication → Providers → Email**: ensure **Confirm email** is ON (default).
   - **Authentication → URL Configuration**:
     - **Site URL**: e.g. `https://wandr.guide` or `wandrapp://` for mobile-only.
     - **Redirect URLs**: add `wandrapp://auth/verify-email`, `wandrapp://auth/verify-email?context=confirm`, `wandrapp://reset-password` (must match Expo route to avoid 404), and any web URLs you use (e.g. `https://wandr.app/auth/verify-email`). The confirmation link will only open the app if the redirect we send is in this list.
   - Emails are sent by Supabase’s default sender (no custom domain needed). Rate limits apply; fine for development and low volume.

2. **App**
   - Sign-up and resend already use `emailRedirectTo: 'wandrapp://auth/verify-email'`.
   - When the user taps the link in the email, the app opens with that URL and a hash (`#access_token=...&refresh_token=...`). The app handles this in **AuthContext** (initial URL + `url` event), calls `setSession`, then auth state updates and the user is considered verified. The route `auth/verify-email` shows a success screen (“Email updated”) with an Ok button to continue to the app.

3. **Moving to Mailgun (or any SMTP) later**
   - For a full step-by-step, see **[Mailgun Setup Guide](./mailgun-setup.md)**.
   - **No app code change.** Configure Supabase to use your SMTP:
     - **Authentication → Settings → SMTP Settings** → enable **Custom SMTP** and enter Mailgun (or other) SMTP credentials.
   - Supabase still generates the verification and reset links; only the **delivery** changes. Redirect URLs and deep links stay the same.
   - When you have a custom domain, add it in Mailgun, verify it, then set that as the **Sender email** in Supabase SMTP (e.g. `noreply@yourdomain.com`). Optionally customize **Authentication → Email Templates** (e.g. “Confirm signup”) to use your branding; `{{ .ConfirmationURL }}` still works.

So: implement with default Supabase email first; when you’re ready, add a domain and switch to Mailgun (or another provider) via Supabase SMTP only.

## Supabase Configuration

### Step 1: Configure Redirect URLs

In your Supabase Dashboard:

1. Go to **Authentication** → **URL Configuration**
2. Add the following redirect URLs (all of these must be in the list or the link may not use our redirect):
   - `wandrapp://auth/verify-email` (email verification)
   - `wandrapp://auth/verify-email?context=confirm` (sign-up confirmation; used by the app’s signUp/resend)
   - `wandrapp://reset-password` (password reset; path must match Expo route)
   - `https://wandr.app/auth/verify-email` (web fallback)
   - `https://wandr.app/auth/reset-password` (web fallback)

   **If the confirmation link doesn’t open the app:** the link will look like `.../verify?token=...&redirect_to=...`. If `redirect_to` is a website (e.g. `https://wandr.guide/`) instead of the app scheme (`wandrapp://auth/verify-email?context=confirm`), Supabase is ignoring the app’s `emailRedirectTo`. Fix: ensure the exact app URLs above are in **Redirect URLs**; the app already passes `emailRedirectTo` in signUp/resend, and Supabase will use it only if it’s in the allowed list. Do not rely on Site URL for mobile confirmation—use the app deep link in Redirect URLs.

   **Mobile: use custom scheme so the app receives the tokens.** For email confirmation, the redirect **must** use the `wandrapp://` URLs above, not an https URL. If Supabase redirects to `https://wandr.guide/...`, when the user taps "Open in Wandr" iOS may open the app via Universal Links and **the URL hash (with `access_token` and `refresh_token`) is not passed to the app**. The user's email is confirmed on the server but the app never gets the session. Ensure Redirect URLs list the `wandrapp://` URLs so the confirmation link redirects to the app scheme and the full URL (including hash) is delivered when the app opens.

### Step 2: Configure Email Templates (Optional)

You can customize the email templates in:
- **Authentication** → **Email Templates** → **Confirm signup**
- **Authentication** → **Email Templates** → **Reset Password**

The templates can use variables like `{{ .ConfirmationURL }}` which will be replaced with the redirect URL.

### Step 3: Configure SMTP (Required for Production)

By default, Supabase uses its built-in email service, which has rate limits and may not be suitable for production. To use your own SMTP server:

#### Accessing SMTP Settings

1. Go to **Authentication** → **Settings** → **SMTP Settings**
2. Enable **Custom SMTP** toggle
3. Fill in your SMTP server details

#### Common SMTP Provider Configurations

##### Gmail / Google Workspace

**Note:** Gmail requires an "App Password" for SMTP authentication. Regular passwords won't work.

1. **Enable 2-Step Verification** on your Google account
2. **Generate an App Password**:
   - Go to [Google Account Settings](https://myaccount.google.com/apppasswords)
   - Select "Mail" and "Other (Custom name)"
   - Enter "Supabase" as the name
   - Copy the generated 16-character password

3. **Configure in Supabase**:
   - **Host**: `smtp.gmail.com`
   - **Port**: `587` (TLS) or `465` (SSL)
   - **Username**: Your Gmail address (e.g., `your-email@gmail.com`)
   - **Password**: The 16-character app password (not your regular password)
   - **Sender email**: Your Gmail address
   - **Sender name**: Your app name (e.g., "Wandr")
   - **Enable secure email**: Yes

**Limits:** Gmail allows 500 emails/day for free accounts, 2000/day for Google Workspace.

##### SendGrid

1. **Create a SendGrid account** at [sendgrid.com](https://sendgrid.com)
2. **Create an API Key**:
   - Go to Settings → API Keys
   - Create a new API key with "Mail Send" permissions
   - Copy the API key

3. **Verify your sender**:
   - Go to Settings → Sender Authentication
   - Verify a single sender or domain

4. **Configure in Supabase**:
   - **Host**: `smtp.sendgrid.net`
   - **Port**: `587`
   - **Username**: `apikey` (literally the word "apikey")
   - **Password**: Your SendGrid API key
   - **Sender email**: Your verified sender email
   - **Sender name**: Your app name
   - **Enable secure email**: Yes

**Free tier:** 100 emails/day forever.

##### Mailgun

1. **Create a Mailgun account** at [mailgun.com](https://mailgun.com)
2. **Verify your domain** or use the sandbox domain for testing
3. **Get SMTP credentials**:
   - Go to Sending → Domain Settings → SMTP credentials
   - Copy the SMTP username and password

4. **Configure in Supabase**:
   - **Host**: `smtp.mailgun.org`
   - **Port**: `587`
   - **Username**: Your Mailgun SMTP username
   - **Password**: Your Mailgun SMTP password
   - **Sender email**: Your verified domain email (e.g., `noreply@yourdomain.com`)
   - **Sender name**: Your app name
   - **Enable secure email**: Yes

**Free tier:** 5,000 emails/month for 3 months, then 1,000/month.

##### AWS SES (Simple Email Service)

1. **Set up AWS SES**:
   - Verify your domain or email address in AWS SES
   - Move out of sandbox mode (if needed) by requesting production access
   - Create SMTP credentials in SES → SMTP Settings

2. **Configure in Supabase**:
   - **Host**: Use your SES SMTP endpoint (e.g., `email-smtp.us-east-1.amazonaws.com`)
   - **Port**: `587` (TLS) or `465` (SSL)
   - **Username**: Your SES SMTP username
   - **Password**: Your SES SMTP password
   - **Sender email**: Your verified email/domain
   - **Sender name**: Your app name
   - **Enable secure email**: Yes

**Pricing:** Pay-as-you-go, very affordable ($0.10 per 1,000 emails).

##### Postmark

1. **Create a Postmark account** at [postmarkapp.com](https://postmarkapp.com)
2. **Create a server** and verify your domain
3. **Get SMTP credentials**:
   - Go to Servers → Your Server → SMTP
   - Copy the SMTP username and password

4. **Configure in Supabase**:
   - **Host**: `smtp.postmarkapp.com`
   - **Port**: `587`
   - **Username**: Your Postmark SMTP username
   - **Password**: Your Postmark SMTP password
   - **Sender email**: Your verified sender email
   - **Sender name**: Your app name
   - **Enable secure email**: Yes

**Free tier:** 100 emails/month.

#### Testing SMTP Configuration

After configuring SMTP:

1. **Click "Test Email"** in the Supabase SMTP settings
2. **Check your inbox** (and spam folder) for the test email
3. **Verify the email arrives** and displays correctly
4. **Test the full flow**:
   - Sign up a new user
   - Check that the verification email arrives
   - Verify the email formatting and links work correctly

#### SMTP Troubleshooting

**Issue: "SMTP authentication failed"**

**Solutions:**
- Double-check username and password
- For Gmail, ensure you're using an App Password, not your regular password
- Verify your SMTP credentials are correct
- Check if your provider requires IP whitelisting

**Issue: "Connection timeout"**

**Solutions:**
- Verify the SMTP host and port are correct
- Check if your firewall is blocking the connection
- Try port 465 (SSL) instead of 587 (TLS) or vice versa
- Ensure "Enable secure email" is enabled

**Issue: "Emails not arriving"**

**Solutions:**
- Check spam/junk folder
- Verify sender email is authenticated/verified with your provider
- Check Supabase Dashboard → Authentication → Logs for delivery errors
- Ensure your domain has proper SPF/DKIM records (for domain-based senders)
- Check provider-specific logs (SendGrid, Mailgun, etc.)

**Issue: "Rate limit exceeded"**

**Solutions:**
- Check your provider's rate limits
- Consider upgrading your plan
- Implement email queuing if sending bulk emails
- Use a provider with higher limits (AWS SES, SendGrid)

#### Why this makes switching to Mailgun easy

- **App stays provider-agnostic:** The app only calls Supabase Auth (`signUp`, `resend`, `resetPasswordForEmail`). It never talks to Mailgun or any SMTP directly.
- **Supabase owns the flow:** Confirmation and reset links are built by Supabase; you only change *who sends* the email (Supabase → Mailgun SMTP).
- **Same redirect URLs:** Links still point to `wandrapp://auth/verify-email` (or your web URL). No code or link-format change when you add Mailgun.
- **Optional later:** If you ever need a fully custom flow (e.g. Mailgun API, custom link format), you could add an abstraction layer (e.g. `emailService.sendVerificationEmail()`) and swap implementations; today that’s not required.

#### Recommended Setup for Production

For production apps, we recommend:

1. **Use a dedicated email service** (not Gmail personal account)
2. **Verify your domain** (not just email address) for better deliverability
3. **Set up SPF/DKIM records** on your domain
4. **Monitor email delivery** in Supabase logs
5. **Use a service with good deliverability** (SendGrid, Mailgun, AWS SES)

## Testing Email Verification

### Method 1: Manual URL Verification (Recommended for Development)

Since email links go to `localhost:3000` which doesn't work on mobile devices, you can manually verify:

1. **Sign up** with a new email address
2. **Check your email** for the verification link
3. **Copy the entire URL** from the email (it will look like: `http://localhost:3000/#access_token=...`)
4. **Open the app** and navigate to the Email Verification screen
5. **Tap "Show Manual Verification (Testing)"** (only visible in dev mode)
6. **Paste the URL** into the text field
7. **Tap "Verify with URL"**

The app will extract the access token from the URL and verify your email.

### Method 2: Deep Link Handling (Production)

For production, configure Supabase to use the deep link scheme `wandrapp://auth/verify-email`. When users click the verification link in their email:

1. The link will open the app via deep link (or bring it to the foreground).
2. **AuthContext** handles the URL (`Linking.getInitialURL()` on cold start and `Linking.addEventListener('url')` when the app is already open): it parses the hash (`#access_token=...&refresh_token=...`), calls `setSession`, and the auth state listener updates `isEmailVerified` and user.
3. The verify-email screen (or guard) then redirects the user to the main app.

Deep link handling is implemented in `AuthContext`; no extra setup is required. For local testing without a real link, use Method 1.

### Method 3: Web Testing

If testing on web:

1. Configure Supabase redirect URL to: `http://localhost:8081/auth/verify-email` (or your web dev server URL)
2. Click the verification link in the email
3. The web app will handle the redirect automatically

## Troubleshooting

### Issue: "No access token found in URL"

**Solution:** Make sure you're copying the entire URL including the hash fragment (`#access_token=...`). The URL should start with `http://` or `https://` and contain `#access_token=`.

### Issue: "Invalid or expired verification token"

**Solution:** 
- Verification tokens expire after a certain time (usually 1 hour)
- Request a new verification email using the "Resend Verification Email" button
- Make sure you're using the most recent verification email

### Issue: Email links still go to localhost

**Solution:**
1. Check Supabase Dashboard → Authentication → URL Configuration
2. Make sure `wandrapp://auth/verify-email` is in the redirect URLs list
3. The app code now uses this redirect URL automatically
4. For testing, use the manual verification method (Method 1)

### Issue: Deep links don't work

**Solution:**
1. Make sure the app scheme `wandrapp://` is configured in `app.json`
2. Rebuild the native app after changing deep link configuration
3. For testing, use manual verification instead

### Issue: "Nothing happens" after tapping "Open in Wandr" (email confirmed but not signed in)

**Cause:** The confirmation link may have redirected to an https URL (e.g. `https://wandr.guide/...`) instead of `wandrapp://`. When the app opens via Universal Links, **iOS does not pass the URL hash** to the app, so the app never receives `access_token`/`refresh_token` and cannot set the session. The email is already confirmed on the server (so sign-in works later), but the app did not get the tokens.

**Solution:**
1. In Supabase Dashboard → **Authentication** → **URL Configuration**, ensure **Redirect URLs** include the exact `wandrapp://auth/verify-email` and `wandrapp://auth/verify-email?context=confirm` URLs (not only https).
2. Ensure the app sends `emailRedirectTo: 'wandrapp://auth/verify-email?context=confirm'` on sign-up and resend (already done in app code); Supabase will only use it if it is in the allowed Redirect URLs list.
3. If the link still redirects to https, the app will show a fallback "Email confirmed" screen and prompt the user to sign in; the user can sign in normally because the email is already verified.

## Production Setup

For production:

1. **Configure Supabase redirect URLs** to use your production domain:
   - `https://wandr.guide/auth/verify-email`
   - `wandrapp://auth/verify-email` (for mobile apps)

2. **Set up deep link handling** in your app (already configured in `app.json`)

3. **Test the flow**:
   - Sign up → Receive email → Click link → App opens → Email verified

4. **Monitor email delivery** in Supabase Dashboard → Authentication → Logs

## Code Overview

Email verification is implemented as follows:

- **AuthContext**: `isEmailVerified` state; `resendVerificationEmail` and `verifyEmailWithToken`; **deep link handling** (initial URL + `url` event) to parse `#access_token`/`refresh_token` and call `setSession` when the app is opened from the verification or reset-password link. When the link has no hash (e.g. Universal Link), sets `openedVerifyEmailWithoutHash` and `pendingDeepLinkHref` so the success screen still shows and the app navigates to it.
- **EmailVerificationScreen**: Resend button and, in dev, manual “paste URL” verification.
- **Redirect URLs**: Sign-up and resend use `emailRedirectTo: 'wandrapp://auth/verify-email'` (reset uses `wandrapp://reset-password` so the app route `/reset-password` matches and avoids 404).
- **AuthDeepLinkNavigator**: Mounted in the root layout; consumes `pendingDeepLinkHref` and calls `router.replace()` so the user lands on the correct screen after opening from an email link.
- **auth/verify-email** (success screen): When `openedVerifyEmailWithoutHash` or `?opened=1` is present (no-hash fallback), shows the same "Email confirmed" message so the user can then sign in from the app.
- **EmailVerificationGuard**: Redirects signed-in but unverified users to the verify-email screen.

## Notes

- Email verification is **required** for signed-in users to access main app features
- Guests can still use the app without email verification
- The verification screen automatically redirects when email becomes verified
- Manual verification is only available in development mode (`__DEV__`)

