# Quibo Authentication Setup Guide

This guide walks you through setting up and testing the authentication system in the Quibo app.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Environment Configuration](#environment-configuration)
3. [Supabase Configuration](#supabase-configuration)
4. [Testing Authentication](#testing-authentication)
5. [Troubleshooting](#troubleshooting)
6. [Architecture Overview](#architecture-overview)

---

## Prerequisites

Before you begin, ensure you have:

- A Supabase project created at [supabase.com](https://supabase.com)
- Node.js 24.x (≥24.3.0) and npm 11.x installed (`nvm use` at repo root)
- Expo CLI installed (`npm install -g expo-cli`)
- The Quibo app repository cloned (`move37-fun/quibo-app`)

---

## Environment Configuration

### Step 1: Create `.env` file

Create a `.env` file in the root of your project:

```bash
# .env
EXPO_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
```

### Step 2: Get your Supabase credentials

1. Go to your Supabase project dashboard
2. Navigate to **Settings** → **API**
3. Copy the following:
   - **Project URL** → `EXPO_PUBLIC_SUPABASE_URL`
   - **Project API keys** → **anon/public** → `EXPO_PUBLIC_SUPABASE_ANON_KEY`

### Step 3: Update type generation script

In `package.json`, update the `types:generate` script with your project reference ID:

```json
"types:generate": "npx supabase gen types typescript --project-id YOUR_PROJECT_REF --schema public > src/lib/supabase-types.ts"
```

Replace `YOUR_PROJECT_REF` with your actual project ID (found in project settings URL).

---

## Supabase Configuration

### Step 1: Set up the database schema

The database schema is documented in [`docs/db-structure.md`](./db-structure.md). You need to create the following tables:

1. **profiles** - User profiles (linked to `auth.users`)
2. **guides** - User-created guides
3. **guide_waypoints** - Waypoints within guides
4. **places** - Reusable places (locations)
5. Other tables as needed (see db-structure.md)

### Step 2: Configure Row Level Security (RLS)

**Critical:** The `profiles` table must have RLS policies that allow users to insert their own profile on sign-up.

```sql
-- Enable RLS
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- Allow users to read all profiles
CREATE POLICY "Profiles are viewable by everyone"
  ON profiles FOR SELECT
  USING (true);

-- Allow users to insert their own profile
CREATE POLICY "Users can insert their own profile"
  ON profiles FOR INSERT
  WITH CHECK (id = auth.uid());

-- Allow users to update their own profile
CREATE POLICY "Users can update their own profile"
  ON profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());
```

### Step 3: Configure Auth settings

In Supabase Dashboard → **Authentication** → **Settings**:

1. **Email confirmation**:
   - For development: Disable email confirmation for faster testing
   - For production: Enable email confirmation and set up email templates

2. **Redirect URLs**:
   - Add your app's redirect URLs (e.g., `exp://localhost:8081`, your production URL)
   - For OAuth, add your app's deep link scheme

3. **Password requirements**:
   - Minimum 6 characters (enforced in app code)

4. **Leaked password protection** (recommended for production):
   - In **Authentication** → **Providers** → **Email**, enable "Prevent use of leaked passwords".
   - Supabase checks new passwords against HaveIBeenPwned.org to reject compromised passwords.
   - Available on Pro Plan and above. See [Password security](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

### Step 4: Optional - Auto-create profiles with trigger

To automatically create a profile when a user signs up (alternative to app-side creation):

```sql
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email)
  VALUES (NEW.id, NEW.email)
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
```

**Note:** The current implementation creates profiles in the app code, which provides better error handling and logging.

---

## Testing Authentication

### Step 1: Start the development server

```bash
npm start
```

Or for specific platforms:

```bash
npm run ios      # iOS simulator
npm run android  # Android emulator
npm run web      # Web browser
```

### Step 2: Test Sign-Up

1. Open the app
2. Tap **"Sign Up"** on the home screen
3. Fill in:
   - **Full Name**: Test User
   - **Email**: test@example.com
   - **Password**: test123 (minimum 6 characters)
4. Tap **"Sign Up"**

**Expected behavior:**

- Console logs show: `🟢 [AUTH] Sign up attempt`
- Console logs show: `🟢 [AUTH] Auth user created`
- Console logs show: `🟢 [AUTH] Profile created successfully`
- Console logs show: `✅ User authenticated, redirecting to …`
- App redirects to the main app (tabbed layout)
- User is now signed in (name appears in header)

### Step 3: Test Sign-In

1. Sign out if needed
2. Tap **"Sign In"**
3. Enter credentials from Step 2
4. Tap **"Sign In"**

**Expected behavior:**

- Console logs show: `🟢 [AUTH] Sign in attempt`
- Console logs show: `🟢 [AUTH] Sign in successful`
- Console logs show: `🟢 [AUTH] Profile loaded after sign in`
- App redirects to home screen
- User is signed in

### Step 4: Test session persistence

1. Close the app completely
2. Reopen the app

**Expected behavior:**

- Console logs show: `🟢 [AUTH] Checking stored authentication`
- Console logs show: `🟢 [AUTH] Session found`
- Console logs show: `🟢 [AUTH] Profile loaded successfully`
- User is automatically signed in (no auth screen shown)

### Step 5: Test Sign-Out

1. Tap the user button in the header (shows "Name • Sign Out")
2. Tap to sign out

**Expected behavior:**

- Console logs show: `🟢 [AUTH] Sign out initiated`
- Console logs show: `🟢 [AUTH] Sign out successful`
- User is returned to unauthenticated state
- Auth buttons reappear

---

## Troubleshooting

### Issue: "Missing or invalid Supabase credentials"

**Symptom:** Console error when app starts

```
❌ Missing or invalid Supabase credentials!
Please set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in your .env file
```

**Solution:**

1. Verify `.env` file exists in project root
2. Check that variable names are prefixed with `EXPO_PUBLIC_`
3. Restart the development server after creating/modifying `.env`
4. For Expo Go, restart the app

---

### Issue: "Permission denied when creating profile"

**Symptom:** Sign-up fails with profile creation error

```
🔴 [AUTH] Profile creation failed: new row violates row-level security policy
```

**Solution:**

1. Check that RLS policies on `profiles` table allow `INSERT` for `auth.uid()`
2. Verify the policy:
   ```sql
   CREATE POLICY "Users can insert their own profile"
     ON profiles FOR INSERT
     WITH CHECK (id = auth.uid());
   ```
3. Ensure RLS is enabled on the table
4. Test the policy in Supabase SQL editor:
   ```sql
   SET LOCAL role TO 'authenticated';
   SET LOCAL request.jwt.claim.sub TO 'some-uuid';
   INSERT INTO profiles (id, email) VALUES ('some-uuid', 'test@test.com');
   ```

---

### Issue: "Profile not found after sign in"

**Symptom:** Sign-in succeeds but profile fetch fails

**Solution:**

1. Check if profile exists in database:
   ```sql
   SELECT * FROM profiles WHERE email = 'your-email@example.com';
   ```
2. If missing, sign up again (which should create it)
3. If sign-up doesn't create profile, check:
   - RLS policies (see above)
   - Database triggers (if using auto-create trigger)
   - App logs for specific error messages

---

### Issue: Email confirmation required

**Symptom:** Sign-up succeeds but user can't sign in, receives email verification message

**Solution:**

1. Check inbox (and spam) for confirmation email
2. Click the confirmation link
3. Try signing in again
4. Or, disable email confirmation in Supabase for development:
   - Go to **Authentication** → **Settings** → **Email** → **Email confirmation**
   - Uncheck "Enable email confirmations"

---

### Issue: Navigation redirect not working

**Symptom:** After sign-up/sign-in, user stays on auth screen instead of redirecting

**Solution:**

1. Check that `expo-router` is properly configured
2. Verify `src/app/(tabs)/` and root layout exist
3. Check browser/metro console for navigation errors
4. Ensure the auth flow triggers redirect to the main app (e.g. `router.replace` to the tab root) — check logs

---

### Issue: User state not persisting after app restart

**Symptom:** User has to sign in again every time they open the app

**Solution:**

1. Check that `@react-native-async-storage/async-storage` is installed
2. Verify storage permissions on mobile device
3. Check that `persistSession: true` is set in Supabase client config
4. For web, check that browser cookies/localStorage are not being cleared

---

## Architecture Overview

### Authentication Flow

```
┌─────────────────────────────────────────────────────────────┐
│                       Sign-Up Flow                          │
└─────────────────────────────────────────────────────────────┘

1. User fills sign-up form (email, password, display name)
2. App calls supabase.auth.signUp()
3. Supabase Auth creates user in auth.users
4. If email confirmation disabled: session is created immediately
5. App checks if profile exists in public.profiles
6. If not exists: App creates profile with user.id, email, display_name
7. App sets user state and triggers redirect to the main app (tabbed layout)
8. User is authenticated and redirected

┌─────────────────────────────────────────────────────────────┐
│                       Sign-In Flow                          │
└─────────────────────────────────────────────────────────────┘

1. User fills sign-in form (email, password)
2. App calls supabase.auth.signInWithPassword()
3. Supabase Auth validates credentials
4. If valid: session is created
5. App fetches profile from public.profiles
6. App sets user state and triggers redirect to the main app (tabbed layout)
7. User is authenticated and redirected

┌─────────────────────────────────────────────────────────────┐
│                   Session Persistence                       │
└─────────────────────────────────────────────────────────────┘

1. App starts
2. AuthContext calls supabase.auth.getSession()
3. If session exists and valid:
   - Fetch profile from public.profiles
   - Set user state
   - User is automatically signed in
4. If no session: User sees auth screens

┌─────────────────────────────────────────────────────────────┐
│                   Auth State Listener                       │
└─────────────────────────────────────────────────────────────┘

1. AuthContext subscribes to supabase.auth.onAuthStateChange()
2. On SIGNED_IN event: fetch and set profile
3. On SIGNED_OUT event: clear user state
4. Listener remains active throughout app lifecycle
```

### File Structure

```
quibo-app/
├── src/
│   ├── contexts/
│   │   └── AuthContext.tsx      # Auth state management, sign-up/in/out logic
│   ├── screens/
│   │   └── auth.tsx             # Sign-in and sign-up UI (component: AuthScreen)
│   ├── lib/
│   │   ├── supabase.ts          # Supabase client configuration
│   │   └── supabase-types.ts    # Generated TypeScript types
│   └── app/
│       ├── _layout.tsx          # Root layout
│       ├── index.tsx            # Entry (redirects native to tabs)
│       └── (tabs)/              # Tabbed layout (navigate, explore, saved, profile)
├── docs/
│   ├── db-structure.md         # Database schema documentation
│   └── auth-setup.md           # This file
```

### Key Components

- **AuthContext**: Manages authentication state, provides sign-up/in/out functions
- **auth.tsx (AuthScreen)**: UI for sign-up and sign-in forms
- **NavigateScreen**: Main navigate tab, shows auth buttons when not signed in
- **expo-router**: Handles redirect to the main app (tabs) after successful auth
- **supabase.ts**: Configures Supabase client with storage adapter

### Account deletion

Account deletion is implemented via the **delete-account** Edge Function (`supabase/functions/delete-account/`). It requires the migration `20260305100000_delete_account_storage_objects_by_owner.sql` (RPC `get_storage_object_keys_by_owner`) to be applied. See [CLAUDE.md](../CLAUDE.md) (Supabase and Migrations) for deployment to both test and live projects.

---

## Next Steps

After setting up authentication, you can:

1. **Add OAuth providers** (Google, Apple) in Supabase settings
2. **Implement password reset** using `supabase.auth.resetPasswordForEmail()`
3. **Add profile editing** to allow users to update display name, bio, etc.
4. **Implement protected routes** that require authentication
5. **Add user profile page** to view and edit profile information

---

## Acceptance Criteria Checklist

- [ ] Email+password sign-up creates an auth user
- [ ] Profile row is created in `public.profiles` with matching `id`
- [ ] After sign-up, user is redirected to the main app (tabbed layout)
- [ ] Email+password sign-in works and redirects to the main app
- [ ] User profile data is displayed in the app (name in header)
- [ ] No RLS errors appear in console during auth operations
- [ ] Session persists after app restart (user stays logged in)
- [ ] User can sign out successfully
- [ ] OAuth sign-in works (if configured)

---

## Support

For issues or questions:

1. Check the [troubleshooting section](#troubleshooting)
2. Review the [database documentation](./db-structure.md)
3. Check Supabase logs in the dashboard
4. Review app console logs for detailed auth events

All authentication events are logged with `🟢` (success) or `🔴` (error) prefixes for easy debugging.
