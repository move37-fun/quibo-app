-- App Starter template: minimal schema for auth, profiles, and account settings.
-- Apply on a fresh Supabase project only (squashed Phase 4; not for in-place downgrade from Wandr schema).

-- ============================================================================
-- profiles
-- ============================================================================

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  username text UNIQUE,
  display_name text,
  first_name text,
  last_name text,
  full_name text,
  profile_picture text,
  description text,
  preferred_language text DEFAULT 'en',
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT profiles_preferred_language_check
    CHECK (preferred_language IS NULL OR length(preferred_language) >= 2)
);

COMMENT ON TABLE public.profiles IS
  'Public user profile linked 1:1 to auth.users. Created on signup via handle_new_user trigger.';

COMMENT ON COLUMN public.profiles.id IS 'Primary key; matches auth.users.id.';
COMMENT ON COLUMN public.profiles.email IS 'User email copied from auth.users at profile creation.';
COMMENT ON COLUMN public.profiles.username IS 'Unique public handle; normalized by normalize_username trigger.';
COMMENT ON COLUMN public.profiles.display_name IS 'Display name shown in the app and on public profile surfaces.';
COMMENT ON COLUMN public.profiles.first_name IS 'Optional given name from signup metadata or profile edit.';
COMMENT ON COLUMN public.profiles.last_name IS 'Optional family name from signup metadata or profile edit.';
COMMENT ON COLUMN public.profiles.full_name IS 'Derived from first_name and last_name by update_full_name trigger.';
COMMENT ON COLUMN public.profiles.profile_picture IS 'Storage object key or public URL for user-avatars bucket avatar.';
COMMENT ON COLUMN public.profiles.description IS 'Optional user bio shown on profile.';
COMMENT ON COLUMN public.profiles.preferred_language IS 'Preferred app language code (ISO 639-1, e.g. en, es). Defaults to en.';
COMMENT ON COLUMN public.profiles.created_at IS 'Row creation timestamp.';
COMMENT ON COLUMN public.profiles.updated_at IS 'Row last update timestamp; maintained by update_updated_at_column trigger.';

CREATE INDEX idx_profiles_username ON public.profiles(username);
CREATE INDEX idx_profiles_email ON public.profiles(email);
CREATE INDEX idx_profiles_preferred_language ON public.profiles(preferred_language);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- Trigger helpers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.update_updated_at_column() IS
  'Sets updated_at to now() on row update. Used by profiles and other tables that track modification time.';

CREATE OR REPLACE FUNCTION public.update_full_name()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.first_name IS NOT NULL OR NEW.last_name IS NOT NULL THEN
    NEW.full_name = trim(concat(coalesce(NEW.first_name, ''), ' ', coalesce(NEW.last_name, '')));
    IF NEW.full_name = '' THEN
      NEW.full_name = NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.update_full_name() IS
  'Derives profiles.full_name from first_name and last_name before insert or update.';

CREATE OR REPLACE FUNCTION public.normalize_username()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.username IS NOT NULL THEN
    NEW.username = lower(trim(NEW.username));
    IF NEW.username !~ '^[a-z0-9_.-]+$' THEN
      RAISE EXCEPTION 'Username can only contain lowercase letters, numbers, underscores, dots, and hyphens';
    END IF;
    IF NEW.username !~ '^[a-z0-9]([a-z0-9_.-]*[a-z0-9])?$' THEN
      RAISE EXCEPTION 'Username cannot start or end with an underscore, dot, or hyphen';
    END IF;
    IF length(NEW.username) < 3 OR length(NEW.username) > 30 THEN
      RAISE EXCEPTION 'Username must be between 3 and 30 characters';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.normalize_username() IS
  'Normalizes profile usernames to lowercase; validates ASCII (a-z, 0-9, _, ., -), length 3-30, and requires first/last character to be alphanumeric.';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $$
DECLARE
  raw_email     TEXT;
  meta_first     TEXT;
  meta_last      TEXT;
  meta_username  TEXT;
  base           TEXT;
  candidate      TEXT;
  counter        INT := 0;
  final_username TEXT;
  final_display  TEXT;
BEGIN
  raw_email := NEW.email;

  meta_first    := NULLIF(trim(NEW.raw_user_meta_data->>'first_name'), '');
  meta_last     := NULLIF(trim(NEW.raw_user_meta_data->>'last_name'), '');
  meta_username := NULLIF(lower(trim(NEW.raw_user_meta_data->>'username')), '');

  IF meta_username IS NOT NULL
     AND length(meta_username) >= 3
     AND length(meta_username) <= 30
     AND meta_username ~ '^[a-z0-9]([a-z0-9_.-]*[a-z0-9])?$' THEN
    IF EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE lower(p.username) = meta_username
    ) THEN
      RAISE EXCEPTION 'duplicate key value violates unique constraint "profiles_username_key"'
        USING ERRCODE = '23505',
              DETAIL = format('Key (username)=(%s) already exists.', meta_username);
    END IF;
    final_username := meta_username;
  ELSE
    base := coalesce(
              NULLIF(split_part(raw_email, '@', 1), ''),
              meta_first,
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)
           );
    base := lower(base);
    base := regexp_replace(base, '[^a-z0-9_.-]+', '', 'g');
    base := trim(both '._-' from base);
    IF length(base) < 3 THEN
      base := base || lpad('', 3 - length(base), '0');
    END IF;
    candidate := base;
    counter := 0;
    WHILE EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE lower(p.username) = lower(candidate)
    ) LOOP
      counter := counter + 1;
      candidate := base || counter::text;
      IF length(candidate) > 30 THEN
        candidate := substr(candidate, 1, 30);
      END IF;
    END LOOP;
    final_username := trim(both '._-' from candidate);
    IF length(final_username) < 3 THEN
      final_username := final_username || lpad('', 3 - length(final_username), '0');
    END IF;
    IF length(final_username) > 30 THEN
      final_username := substr(final_username, 1, 30);
      final_username := trim(both '._-' from final_username);
    END IF;
    IF length(final_username) < 3 THEN
      final_username := final_username || lpad('', 3 - length(final_username), '0');
    END IF;
  END IF;

  final_display := coalesce(
    NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
    NULLIF(trim(coalesce(meta_first, '') || ' ' || coalesce(meta_last, '')), ''),
    NEW.raw_user_meta_data->>'name',
    split_part(coalesce(NEW.email, ''), '@', 1)
  );

  INSERT INTO public.profiles (
    id,
    email,
    first_name,
    last_name,
    username,
    display_name,
    description
  )
  VALUES (
    NEW.id,
    NEW.email,
    meta_first,
    meta_last,
    final_username,
    final_display,
    NULL
  );

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_new_user() IS
  'Auth trigger that creates profile rows for new users. Usernames must match normalize_username rules; auto-generated names trim leading/trailing ._- from the email-derived base.';

-- ============================================================================
-- Triggers on profiles
-- ============================================================================

CREATE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_profiles_full_name
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.update_full_name();

CREATE TRIGGER normalize_profiles_username
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_username();

-- ============================================================================
-- Auth signup trigger (required when email confirmation returns no session)
-- ============================================================================

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- RLS policies
-- ============================================================================

CREATE POLICY profiles_select_public
  ON public.profiles
  FOR SELECT
  USING (true);

COMMENT ON POLICY profiles_select_public ON public.profiles IS
  'Profiles are public-readable for display names, usernames, and avatars.';

CREATE POLICY profiles_insert_own
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (id = auth.uid());

COMMENT ON POLICY profiles_insert_own ON public.profiles IS
  'Authenticated users may insert their own profile row when id matches auth.uid().';

CREATE POLICY profiles_update_own
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

COMMENT ON POLICY profiles_update_own ON public.profiles IS
  'Authenticated users may update only their own profile row.';

CREATE POLICY profiles_delete_own
  ON public.profiles
  FOR DELETE
  TO authenticated
  USING (id = auth.uid());

COMMENT ON POLICY profiles_delete_own ON public.profiles IS
  'Authenticated users may delete their own profile row (optional client path; delete-account uses auth CASCADE).';

CREATE POLICY profiles_insert_auth_service
  ON public.profiles
  FOR INSERT
  TO supabase_auth_admin
  WITH CHECK (true);

COMMENT ON POLICY profiles_insert_auth_service ON public.profiles IS
  'Allows handle_new_user auth trigger to insert profiles when auth.uid() is null.';

CREATE POLICY profiles_delete_auth_service
  ON public.profiles
  FOR DELETE
  TO supabase_auth_admin
  USING (true);

COMMENT ON POLICY profiles_delete_auth_service ON public.profiles IS
  'Allows auth.users ON DELETE CASCADE to remove profiles when auth.uid() is null.';

-- ============================================================================
-- Grants
-- ============================================================================

GRANT SELECT ON public.profiles TO anon;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
