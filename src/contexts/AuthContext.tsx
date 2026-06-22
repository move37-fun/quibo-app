/**
 * Auth context: session, user profile, and auth operations.
 *
 * Flows: sign-in / sign-up (with optional email confirmation), sign-out, forgot-password (reset email),
 * in-app change-password (current + new), update-password (recovery session only), profile update (including email change with confirmation),
 * resend verification, verify-email-via-URL, delete account. Deep links (verify-email, reset-password) are handled here via Linking; we set session from hash and sync profile email when needed.
 */
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import { APP_PUBLIC_URL } from '../constants/app';
import { getCapturedInitialUrl } from '../lib/linkingBootstrap';
import type { TablesUpdate } from '../lib/supabase-types';
import { Profile, supabase } from '../lib/supabase';
import { invalidateAllCache } from '../lib/query-cache';
import { addSentryBreadcrumb, setSentryUser, clearSentryUser } from '../lib/sentry';

/** Auth deep link paths we handle (token in hash). Route (auth)/verify-email is at /verify-email. */
const AUTH_VERIFY_EMAIL_PATH = 'verify-email';
const AUTH_RESET_PASSWORD_PATH = 'auth/reset-password';
const AUTH_RESET_PASSWORD_PATH_SHORT = 'reset-password';

/** Auth redirect URLs for Universal Links (Supabase must allow these in Dashboard → Auth → Redirect URLs). */
const AUTH_VERIFY_EMAIL_REDIRECT = `${APP_PUBLIC_URL}/verify-email`;
const AUTH_VERIFY_EMAIL_CONFIRM_REDIRECT = `${APP_PUBLIC_URL}/verify-email?context=confirm`;
const AUTH_RESET_PASSWORD_REDIRECT = `${APP_PUBLIC_URL}/reset-password`;
/** Native-only: custom scheme so the app opens and receives the token hash; web keeps HTTPS. */
const NATIVE_RESET_PASSWORD_REDIRECT = 'quiboapp://reset-password';
/** Native verify-email: same as above so the app opens and receives the hash; web keeps HTTPS. */
const NATIVE_VERIFY_EMAIL_REDIRECT = 'quiboapp://auth/verify-email';
const NATIVE_VERIFY_EMAIL_CONFIRM_REDIRECT = 'quiboapp://auth/verify-email?context=confirm';

/** Timeouts for profile fetch; ensure loading is always cleared even if fetch hangs. */
const PROFILE_FETCH_TIMEOUT_MS = 10000;
const CHECK_AUTH_PROFILE_TIMEOUT_MS = 5000;
const CHECK_AUTH_SAFETY_TIMEOUT_MS = 10000;

/**
 * Parses an auth URL (e.g. from email link), sets session from hash tokens.
 * Returns true if URL was an auth link and session was set (or attempted).
 * Following Supabase default: opening the link signs the user in; they can set a new password on the screen we show or later in Account → Security.
 */
async function handleAuthDeepLinkUrl(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname?.replace(/^\//, '') || parsed.hostname || '';
    const isVerifyEmail = path.includes(AUTH_VERIFY_EMAIL_PATH) || url.includes(AUTH_VERIFY_EMAIL_PATH);
    const isResetPassword =
      path.includes(AUTH_RESET_PASSWORD_PATH) ||
      path.includes(AUTH_RESET_PASSWORD_PATH_SHORT) ||
      url.includes(AUTH_RESET_PASSWORD_PATH) ||
      url.includes(AUTH_RESET_PASSWORD_PATH_SHORT);
    if (!isVerifyEmail && !isResetPassword) return false;

    const hash = parsed.hash?.substring(1);
    if (!hash) return false;
    const params = new URLSearchParams(hash);
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');
    if (!accessToken) return false;

    logAuthEvent('Auth deep link: setting session', { path: path.substring(0, 30) });
    const { data, error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken || '',
    });
    if (error) {
      logAuthEvent('Auth deep link setSession failed', null, error);
      return false;
    }
    if (data?.user) {
      logAuthEvent('Auth deep link session set', { userId: data.user.id });
      // Sync profile email when user confirmed a new address (e.g. after updateUser email change).
      const { error: profileSyncError } = await supabase
        .from('profiles')
        .update({ email: data.user.email ?? '' })
        .eq('id', data.user.id);
      if (profileSyncError) {
        logAuthEvent('Auth deep link profile email sync failed', null, profileSyncError);
      }
    }
    return true;
  } catch (e) {
    logAuthEvent('Auth deep link parse error', null, e);
    return false;
  }
}

interface User {
  id: string;
  email: string;
  displayName: string | null;
  username: string | null;
  profilePicture: string | null;
  firstName: string | null;
  lastName: string | null;
  description: string | null;
  updatedAt: string | null;
}

interface UpdateProfileData {
  firstName?: string;
  lastName?: string;
  displayName?: string;
  username?: string;
  email?: string;
  description?: string;
  profilePicture?: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isEmailVerified: boolean;
  signIn: (email: string, password: string) => Promise<{ success: boolean; error?: string; emailNotConfirmed?: boolean }>;
  signUp: (email: string, password: string, firstName: string, lastName: string, username: string) => Promise<{ success: boolean; error?: string; needsEmailConfirmation?: boolean; hadSession?: boolean }>;
  signOut: () => void;
  updateProfile: (data: UpdateProfileData) => Promise<{ success: boolean; error?: string; emailConfirmationSent?: boolean }>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  /** Set new password when user has a recovery session (e.g. after clicking reset-password link). Use in a "set new password" form on the reset-password route. */
  updatePassword: (newPassword: string) => Promise<{ success: boolean; error?: string }>;
  /** Verify current password and set new one. Use for in-app change password (e.g. Account → Security). */
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  resendVerificationEmail: (email: string) => Promise<{ success: boolean; error?: string }>;
  /** Checks if a normalized username is currently available in profiles. */
  checkUsernameAvailability: (username: string) => Promise<{ available: boolean; error?: string }>;
  verifyEmailWithToken: (url: string) => Promise<{ success: boolean; error?: string }>;
  /** Process an auth URL (e.g. current page with hash) and set session from tokens. Used by reset-password page before redirect so tokens are not lost. */
  setSessionFromAuthUrl: (url: string) => Promise<boolean>;
  /** Permanently deletes the current user's account and all associated data. */
  deleteAccount: () => Promise<{ success: boolean; error?: string }>;
  isGuest: boolean;
  setGuestMode: (isGuest: boolean) => void;
  /** Set by deep link handler when app opened at verify-email path but URL had no hash (e.g. Universal Link). Success screen shows "Email confirmed" and clears this when shown. */
  openedVerifyEmailWithoutHash: boolean;
  /** Clear openedVerifyEmailWithoutHash after the success screen has shown it. */
  clearOpenedVerifyEmailWithoutHash: () => void;
  /** Pending navigation after handling auth deep link (session set or no-hash fallback). Consumed by layout to router.replace. */
  pendingDeepLinkHref: string | null;
  /** Clear pending deep link navigation after the layout has performed it. */
  clearPendingDeepLinkHref: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Helper to convert Profile to User
function profileToUser(profile: Profile): User {
  const email = profile.email || '';
  return {
    id: profile.id,
    email,
    displayName: profile.display_name || profile.full_name || (email ? email.split('@')[0] : null),
    username: profile.username,
    profilePicture: profile.profile_picture,
    firstName: profile.first_name,
    lastName: profile.last_name,
    description: profile.description,
    updatedAt: profile.updated_at,
  };
}

/** Minimal user from auth user (e.g. after sign-up with no session) so the guard can redirect to verify-email. */
function authUserToMinimalUser(authUser: { id: string; email?: string | null }): User {
  const email = authUser.email ?? '';
  return {
    id: authUser.id,
    email,
    displayName: email ? email.split('@')[0] : null,
    username: null,
    profilePicture: null,
    firstName: null,
    lastName: null,
    description: null,
    updatedAt: null,
  };
}

/** Minimal user from auth session so we can show the account screen immediately; full profile loads in background. */
function sessionToMinimalUser(session: { user: { id: string; email?: string | null } }): User {
  const email = session.user.email ?? '';
  return {
    id: session.user.id,
    email,
    displayName: email ? email.split('@')[0] : null,
    username: null,
    profilePicture: null,
    firstName: null,
    lastName: null,
    description: null,
    updatedAt: null,
  };
}

// Helper to log auth events for debugging and Sentry breadcrumbs.
function logAuthEvent(event: string, data?: any, error?: any) {
  const timestamp = new Date().toISOString();
  if (error) {
    console.error(`🔴 [AUTH ${timestamp}] ${event}:`, error);
    addSentryBreadcrumb('auth', event, 'error', { error: String(error) });
  } else {
    console.log(`🟢 [AUTH ${timestamp}] ${event}:`, data || '');
    addSentryBreadcrumb('auth', event, 'info', data);
  }
}

/**
 * Parses delete-account Edge Function response body from an invoke/catch error.
 * Supabase FunctionsHttpError passes the fetch Response as error.context; we read body via context.json().
 * Returns { error, step } or null.
 */
async function parseDeleteAccountErrorBodyAsync(
  e: unknown
): Promise<{ error: string; step?: string } | null> {
  if (!e || typeof e !== 'object') return null;
  const o = e as { context?: { json?: () => Promise<unknown> } };
  const ctx = o.context;
  if (!ctx || typeof ctx.json !== 'function') return null;
  let raw: unknown;
  try {
    raw = await ctx.json();
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const msg = (raw as Record<string, unknown>).error;
  if (typeof msg !== 'string') return null;
  const step = (raw as Record<string, unknown>).step;
  return { error: msg, step: typeof step === 'string' ? step : undefined };
}

/** Normalize email for auth: lowercase and trim. Use before signIn, signUp, resetPassword, resend. */
function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Canonical app-level error code for username uniqueness conflicts.
 * UI layers map this token to localized, user-friendly copy.
 */
export const USERNAME_TAKEN_ERROR = 'USERNAME_TAKEN';

/**
 * Safely reads a message from unknown Supabase/PostgREST errors.
 */
function getErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const maybeMessage = (error as { message?: unknown }).message;
  if (typeof maybeMessage === 'string') return maybeMessage;
  return '';
}

/**
 * Returns true when an error is caused by a username unique constraint collision.
 */
export function isUsernameTakenError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybeCode = (error as { code?: unknown }).code;
  const code = typeof maybeCode === 'string' ? maybeCode : '';
  const message = getErrorMessage(error).toLowerCase();
  return (
    code === '23505' ||
    message.includes('profiles_username_key') ||
    message.includes('duplicate key value') ||
    message.includes('username')
  );
}

/** Profile fields we can backfill from auth user_metadata when trigger left them empty (e.g. pre-migration sign-ups). */
interface BackfillFromMetadata {
  first_name?: string;
  last_name?: string;
  username?: string;
  display_name?: string;
}

/**
 * Builds profile update object from auth user_metadata when profile is missing name/username.
 * Username is only included if length 3–30 (matches DB constraint). Used after getSession and after signIn.
 */
function buildProfileBackfillFromMetadata(
  meta: Record<string, unknown> | undefined,
  profile: { first_name?: string | null; last_name?: string | null; username?: string | null }
): BackfillFromMetadata | null {
  const metaFirst = meta?.first_name != null ? String(meta.first_name).trim() : '';
  const metaLast = meta?.last_name != null ? String(meta.last_name).trim() : '';
  const metaUsername = meta?.username != null ? String(meta.username).toLowerCase().trim() : '';
  const needsBackfill =
    (metaFirst || metaLast || metaUsername) &&
    (!profile.first_name && !profile.last_name && !profile.username);
  if (!needsBackfill) return null;
  const updates: BackfillFromMetadata = {};
  if (metaFirst) updates.first_name = metaFirst;
  if (metaLast) updates.last_name = metaLast;
  if (metaUsername && metaUsername.length >= 3 && metaUsername.length <= 30) {
    updates.username = metaUsername;
  }
  const displayName =
    (meta?.display_name != null ? String(meta.display_name).trim() : null) ||
    (metaFirst || metaLast ? [metaFirst, metaLast].filter(Boolean).join(' ') : null);
  if (displayName) updates.display_name = displayName;
  return Object.keys(updates).length > 0 ? updates : null;
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [isGuest, setIsGuest] = useState(false);
  const [openedVerifyEmailWithoutHash, setOpenedVerifyEmailWithoutHash] = useState(false);
  const [pendingDeepLinkHref, setPendingDeepLinkHref] = useState<string | null>(null);
  const initialUrlProcessedRef = useRef(false);

  // Expo's useLinkingURL() can return the initial URL synchronously from the native module (more reliable on iOS when app is opened via link).
  const linkingUrl = ExpoLinking.useLinkingURL();

  useEffect(() => {
    // Check for stored authentication on app start
    checkStoredAuth();
    
    // Listen for auth state changes
    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
      logAuthEvent('Auth state change', { event, userId: session?.user?.id });

      if (event === 'SIGNED_IN' && session?.user) {
        const emailVerified = !!session.user.email_confirmed_at;
        setIsEmailVerified(emailVerified);
        // Set minimal user immediately so Account screen can show without waiting for profile fetch.
        setUser(sessionToMinimalUser(session));
        setIsGuest(false);
        setIsLoading(false);

        // Fetch full profile in background and update user when ready (avatar, username, etc.).
        (async () => {
          try {
            const profileFetchPromise = supabase
              .from('profiles')
              .select('*')
              .eq('id', session.user.id)
              .maybeSingle() as unknown as Promise<{ data: Profile | null; error: any }>;
            const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) => {
              setTimeout(() => {
                logAuthEvent('Auth listener profile fetch timeout', { userId: session.user.id });
                resolve({ data: null, error: { message: 'Profile fetch timeout' } });
              }, PROFILE_FETCH_TIMEOUT_MS);
            });
            const { data: profile, error: profileError } = await Promise.race([
              profileFetchPromise,
              timeoutPromise,
            ]);
            if (profileError) {
              logAuthEvent('Auth listener profile fetch error', null, profileError);
              return;
            }
            if (profile) {
              const profileUser = profileToUser(profile);
              setUser(profileUser);
              setSentryUser({ id: profileUser.id, email: profileUser.email });
            } else {
              logAuthEvent('Auth listener no profile found', { userId: session.user.id });
            }
          } catch (err) {
            logAuthEvent('Auth listener profile fetch exception', null, err);
          }
        })();
      } else if (event === 'SIGNED_OUT') {
        setUser(null);
        setIsGuest(false);
        setIsEmailVerified(false);
        clearSentryUser();
      } else if (event === 'TOKEN_REFRESHED' && session?.user) {
        const emailVerified = !!session.user.email_confirmed_at;
        setIsEmailVerified(emailVerified);
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Build Expo Router href from auth deep link URL for post-handling navigation.
  const buildAuthDeepLinkHref = (url: string): string | null => {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname?.replace(/^\//, '') || parsed.hostname || '';
      const search = parsed.search?.replace(/^\?/, '') || '';
      const isVerifyEmail = path.includes(AUTH_VERIFY_EMAIL_PATH) || url.includes(AUTH_VERIFY_EMAIL_PATH);
      const isResetPassword =
        path.includes(AUTH_RESET_PASSWORD_PATH) ||
        path.includes(AUTH_RESET_PASSWORD_PATH_SHORT) ||
        url.includes(AUTH_RESET_PASSWORD_PATH) ||
        url.includes(AUTH_RESET_PASSWORD_PATH_SHORT);
      if (isVerifyEmail) return `/verify-email${search ? `?${search}` : ''}`;
      if (isResetPassword) return '/(auth)/reset-password';
      return null;
    } catch {
      return null;
    }
  };

  // Handle auth deep links (e.g. email verification or password reset link opens the app)
  useEffect(() => {
    const setPendingHref = (href: string) => {
      console.log('[Auth] pendingDeepLinkHref set:', href);
      setPendingDeepLinkHref(href);
    };

    const processUrl = async (url: string | null) => {
      if (!url) return;
      const hasTokens = url.includes('access_token');
      const isVerifyEmailPath =
        url.includes(AUTH_VERIFY_EMAIL_PATH) ||
        url.includes('auth/verify-email'); // legacy URL; we still navigate to /verify-email
      const isResetPasswordPath =
        url.includes(AUTH_RESET_PASSWORD_PATH) || url.includes(AUTH_RESET_PASSWORD_PATH_SHORT);

      if (hasTokens) {
        const handled = await handleAuthDeepLinkUrl(url);
        if (handled) {
          const href = buildAuthDeepLinkHref(url);
          if (href) setPendingHref(href);
        }
        return;
      }

      // No hash (e.g. opened via Universal Link; iOS does not pass hash to app)
      if (isVerifyEmailPath) {
        setOpenedVerifyEmailWithoutHash(true);
        const href = buildAuthDeepLinkHref(url) ?? '/verify-email';
        const hrefWithOpened = href.includes('?') ? `${href}&opened=1` : `${href}?opened=1`;
        setPendingHref(hrefWithOpened);
      }
      if (isResetPasswordPath) {
        setPendingHref('/(auth)/reset-password');
      }
    };

    // Single source for launch URL: prefer useLinkingURL (sync), else getCapturedInitialUrl (async). Process only once.
    if (linkingUrl) {
      void processUrl(linkingUrl);
      initialUrlProcessedRef.current = true;
    } else {
      getCapturedInitialUrl().then((url) => {
        if (!initialUrlProcessedRef.current && url) {
          processUrl(url);
          initialUrlProcessedRef.current = true;
        }
      });
    }

    // Links received while app is open (not launch); always process.
    const subscription = ExpoLinking.addEventListener('url', (event) => {
      const url = event?.url ?? null;
      if (url) void processUrl(url);
    });

    return () => subscription.remove();
  }, [linkingUrl]);

  const checkStoredAuth = async () => {
    // Safety timeout ensures loading is always cleared even if profile fetch hangs.
    const safetyTimeout = setTimeout(() => {
      logAuthEvent('CheckAuth safety timeout', { afterMs: CHECK_AUTH_SAFETY_TIMEOUT_MS });
      setIsLoading(false);
    }, CHECK_AUTH_SAFETY_TIMEOUT_MS);
    
    try {
      logAuthEvent('Checking stored authentication');

      const { data: { session }, error: sessionError } = await supabase.auth.getSession();

      if (sessionError) {
        logAuthEvent('Session check failed', null, sessionError);
        clearTimeout(safetyTimeout);
        setIsLoading(false);
        return;
      }
      
      if (session?.user) {
        logAuthEvent('Session found', { userId: session.user.id, email: session.user.email });

        const emailVerified = !!session.user.email_confirmed_at;
        setIsEmailVerified(emailVerified);

        try {
          const profileFetchPromise = (supabase
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle() as unknown as Promise<{ data: Profile | null; error: any }>);

          const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) => {
            setTimeout(() => {
              logAuthEvent('CheckAuth profile fetch timeout', { userId: session.user.id });
              resolve({ data: null, error: { message: 'Profile fetch timeout' } });
            }, CHECK_AUTH_PROFILE_TIMEOUT_MS);
          });

          const { data: profile, error: profileError } = await Promise.race([
            profileFetchPromise,
            timeoutPromise,
          ]);

          if (profileError) {
            logAuthEvent('Profile fetch failed', null, profileError);
          } else if (profile) {
            const meta = session.user?.user_metadata as Record<string, unknown> | undefined;
            const updates = buildProfileBackfillFromMetadata(meta, profile);
            if (updates) {
              const { data: updated } = await (supabase
                .from('profiles')
                .update(updates)
                .eq('id', session.user.id)
                .select('id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, created_at, updated_at')
                .single() as unknown as Promise<{ data: Profile | null }>);
              if (updated) {
                logAuthEvent('Profile backfilled from user_metadata (stored session)', { email: profile.email });
                const updatedUser = profileToUser(updated);
                setUser(updatedUser);
                setSentryUser({ id: updatedUser.id, email: updatedUser.email });
                clearTimeout(safetyTimeout);
                setIsLoading(false);
                return;
              }
            }
            logAuthEvent('Profile loaded successfully', { email: profile.email });
            const loadedUser = profileToUser(profile);
            setUser(loadedUser);
            setSentryUser({ id: loadedUser.id, email: loadedUser.email });
          } else {
            logAuthEvent('CheckAuth no profile found', { userId: session.user.id });
          }
        } catch (profileFetchError) {
          logAuthEvent('Profile fetch exception', null, profileFetchError);
        }
      } else {
        logAuthEvent('No session found');
        setIsEmailVerified(false);
      }

      clearTimeout(safetyTimeout);
      setIsLoading(false);
    } catch (error) {
      logAuthEvent('Auth check error', null, error);
      clearTimeout(safetyTimeout);
      setIsLoading(false);
    }
  };

  /** Sign in with email/password. Requires verified email if confirmation is enabled. Fetches profile and sets user; onAuthStateChange also runs but we set user here for immediate UI. */
  const signIn = useCallback(async (email: string, password: string): Promise<{ success: boolean; error?: string; emailNotConfirmed?: boolean }> => {
    try {
      // Do not set isLoading(true) here: profile tab uses (isLoading && !user) to show skeleton,
      // which would unmount AuthScreen and lose the emailNotConfirmed → verify-email mode switch.
      const normalizedEmail = normalizeEmail(email);
      logAuthEvent('Sign in attempt', { email: normalizedEmail });
      
      // Sign in with Supabase
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: password,
      });

      if (error) {
        logAuthEvent('Sign in failed', null, error);
        // Provide user-friendly error messages
        if (error.message.includes('Invalid login credentials')) {
          return { 
            success: false, 
            error: 'Invalid email or password. Please try again.' 
          };
        } else if (error.message.includes('Email not confirmed')) {
          return {
            success: false,
            error: 'Please verify your email address before signing in.',
            emailNotConfirmed: true,
          };
        }
        
        return { 
          success: false, 
          error: error.message || 'Failed to sign in. Please try again.' 
        };
      }
      
      if (!data?.user) {
        logAuthEvent('Sign in failed - no user data');
        return { 
          success: false, 
          error: 'No user data returned from sign in.' 
        };
      }
      
      // Check email verification status
      const emailVerified = !!data.user.email_confirmed_at;
      setIsEmailVerified(emailVerified);
      
      if (!emailVerified) {
        logAuthEvent('Sign in attempted but email not verified');
        return { 
          success: false, 
          error: 'Please verify your email address before signing in. Check your inbox for the verification email.' 
        };
      }
      
      logAuthEvent('Sign in successful', { userId: data.user.id });

      const { data: profile, error: profileError } = await (supabase
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .maybeSingle() as unknown as Promise<{ data: Profile | null; error: any }>);

      if (profileError) {
        logAuthEvent('Profile fetch failed after sign in', null, profileError);
        return { 
          success: false, 
          error: `Profile fetch error: ${profileError.message}` 
        };
      }
      
      if (!profile) {
        logAuthEvent('Profile not found after sign in');
        return { 
          success: false, 
          error: 'Profile not found. Please try signing up again.' 
        };
      }

      const meta = data.user?.user_metadata as Record<string, unknown> | undefined;
      const backfillUpdates = buildProfileBackfillFromMetadata(meta, profile);
      if (backfillUpdates) {
        const { data: updated, error: updateErr } = await (supabase
          .from('profiles')
          .update(backfillUpdates)
          .eq('id', data.user.id)
          .select('id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, created_at, updated_at')
          .single() as unknown as Promise<{ data: Profile | null; error: { message: string } | null }>);
        if (!updateErr && updated) {
          logAuthEvent('Profile backfilled from user_metadata', { email: profile.email });
          const updatedUserObj = profileToUser(updated);
          setUser(updatedUserObj);
          setSentryUser({ id: updatedUserObj.id, email: updatedUserObj.email });
          setIsGuest(false);
          setIsLoading(false);
          return { success: true };
        }
      }
      
      logAuthEvent('Profile loaded after sign in', { email: profile.email });

      const userObj = profileToUser(profile);
      setUser(userObj);
      setSentryUser({ id: userObj.id, email: userObj.email });
      setIsGuest(false);
      setIsLoading(false);

      return { success: true };
    } catch (error) {
      logAuthEvent('Sign in unexpected error', null, error);
      return { 
        success: false, 
        error: 'An unexpected error occurred. Please try again.' 
      };
    }
  }, []);

  /** Sign up: create auth user and, if session exists (e.g. email confirmation off), create/update profile. If confirmation required, returns success with message to check email. */
  const signUp = useCallback(async (email: string, password: string, firstName: string, lastName: string, username: string): Promise<{ success: boolean; error?: string; needsEmailConfirmation?: boolean; hadSession?: boolean }> => {
    try {
      setIsLoading(true);
      const normalizedEmail = normalizeEmail(email);
      const trimmedFirstName = firstName.trim();
      const trimmedLastName = lastName.trim();
      const trimmedUsername = username.toLowerCase().trim();
      
      logAuthEvent('Sign up attempt', {
        email: normalizedEmail,
        firstName: trimmedFirstName,
        lastName: trimmedLastName,
        username: trimmedUsername,
      });

      // Validate email format
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(normalizedEmail)) {
        setIsLoading(false);
        return { 
          success: false, 
          error: 'Please enter a valid email address.' 
        };
      }
      
      // Validate password
      if (password.length < 6) {
        setIsLoading(false);
        return { 
          success: false, 
          error: 'Password must be at least 6 characters long.' 
        };
      }
      
      // Validate username
      if (trimmedUsername.length < 3) {
        setIsLoading(false);
        return { 
          success: false, 
          error: 'Username must be at least 3 characters long.' 
        };
      }

      // Proactively check availability so users get immediate feedback.
      const { data: existingUsernameProfile, error: usernameLookupError } = await (supabase
        .from('profiles')
        .select('id')
        .eq('username', trimmedUsername)
        .maybeSingle() as unknown as Promise<{ data: { id: string } | null; error: { message: string } | null }>);
      if (usernameLookupError) {
        logAuthEvent('Username availability check failed', null, usernameLookupError);
      } else if (existingUsernameProfile) {
        setIsLoading(false);
        return {
          success: false,
          error: USERNAME_TAKEN_ERROR,
        };
      }
      
      // Sign up with Supabase Auth. Redirect with context=confirm so success screen shows "Email confirmed".
      const verifyEmailConfirmRedirect =
        Platform.OS === 'web' ? AUTH_VERIFY_EMAIL_CONFIRM_REDIRECT : NATIVE_VERIFY_EMAIL_CONFIRM_REDIRECT;
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password: password,
        options: {
          emailRedirectTo: verifyEmailConfirmRedirect,
          data: {
            first_name: trimmedFirstName,
            last_name: trimmedLastName,
            username: trimmedUsername,
          },
        },
      });
      
      if (error) {
        setIsLoading(false);
        
        // Provide user-friendly error messages
        if (error.message.includes('User already registered') || 
            error.message.includes('already registered') ||
            error.message.includes('already exists') ||
            error.code === 'signup_disabled' ||
            error.message.toLowerCase().includes('email')) {
          // This is expected behavior - user tried to sign up with existing email
          logAuthEvent('Sign up attempted with existing email', { email: normalizedEmail });
          return { 
            success: false, 
            error: 'An account with this email already exists. Please sign in instead or use a different email address.' 
          };
        } else if (error.message.includes('Password should be')) {
          logAuthEvent('Sign up failed - password validation', null, error);
          return { 
            success: false, 
            error: 'Password must be at least 6 characters long.' 
          };
        }
        
        // Unexpected error - log as error
        logAuthEvent('Sign up failed', null, error);
        return { 
          success: false, 
          error: error.message || 'Failed to create account. Please try again.' 
        };
      }
      
      if (!data.user) {
        logAuthEvent('Sign up failed - no user returned', null);
        setIsLoading(false);
        return { 
          success: false, 
          error: 'Failed to create account. Please try again.' 
        };
      }
      
      logAuthEvent('Auth user created', { userId: data.user.id, hasSession: !!data.session });

      const emailConfirmed = !!(data.user as { email_confirmed_at?: string | null }).email_confirmed_at;

      if (data.session) {
        // Session present (confirmed or not). Set isEmailVerified so guard can redirect to verify-email when unverified.
        setIsEmailVerified(emailConfirmed);
        logAuthEvent(emailConfirmed ? 'Session created (email already confirmed)' : 'Session created, email confirmation required');
        // When session exists but email not confirmed, we still set user and guard redirects; return flags so inline auth can show "check your email" and sign out if desired.
        const returnNeedsConfirmation = !emailConfirmed;

        try {
          const { data: existingProfile } = await (supabase
            .from('profiles')
            .select('*')
            .eq('id', data.user.id)
            .maybeSingle() as unknown as Promise<{ data: Profile | null; error: any }>);

          if (existingProfile) {
            logAuthEvent('Profile already exists', { email: existingProfile.email });

            // Update existing profile with new data
            const updateData = {
              first_name: trimmedFirstName,
              last_name: trimmedLastName,
              username: trimmedUsername,
              display_name: `${trimmedFirstName} ${trimmedLastName}`,
            };
            const { data: updatedProfile, error: updateError } = await ((supabase
              .from('profiles') as any)
              .update(updateData)
              .eq('id', data.user.id)
              .select('id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, created_at, updated_at')
              .single() as unknown as Promise<{ data: Profile | null; error: unknown }>);
            
            if (updateError) {
              logAuthEvent('Profile update failed', null, updateError);
              if (isUsernameTakenError(updateError)) {
                setIsLoading(false);
                return { success: false, error: USERNAME_TAKEN_ERROR };
              }
            } else if (updatedProfile) {
              setUser(profileToUser(updatedProfile));
              setIsGuest(false);
              setIsLoading(false);
              return { success: true, ...(returnNeedsConfirmation && { needsEmailConfirmation: true, hadSession: true }) };
            }

            setUser(profileToUser(existingProfile));
            setIsGuest(false);
            setIsLoading(false);
            return { success: true, ...(returnNeedsConfirmation && { needsEmailConfirmation: true, hadSession: true }) };
          }
          
          logAuthEvent('Creating profile', { userId: data.user.id, email: normalizedEmail });

          const profileData = {
            id: data.user.id,
            email: normalizedEmail,
            first_name: trimmedFirstName,
            last_name: trimmedLastName,
            username: trimmedUsername,
            display_name: `${trimmedFirstName} ${trimmedLastName}`,
          };

          const { data: newProfile, error: profileError } = await (supabase
            .from('profiles')
            .insert(profileData as any)
            .select('id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, created_at, updated_at')
            .single() as unknown as Promise<{ data: Profile | null; error: any }>);

          if (profileError) {
            logAuthEvent('Profile creation failed', null, profileError);
            if (isUsernameTakenError(profileError)) {
              setIsLoading(false);
              return {
                success: false,
                error: USERNAME_TAKEN_ERROR,
              };
            }

            // Check if it's an RLS violation
            if (profileError.code === 'PGRST301' || profileError.message.includes('row-level security')) {
              setIsLoading(false);
              return { 
                success: false, 
                error: 'Permission denied when creating profile. Please check RLS policies.' 
              };
            }
            
            setIsLoading(false);
            return { 
              success: false, 
              error: `Failed to create profile: ${profileError.message}` 
            };
          }
          
          if (!newProfile) {
            logAuthEvent('Profile creation returned no data');
            setIsLoading(false);
            return { 
              success: false, 
              error: 'Failed to create profile - no data returned.' 
            };
          }
          
          logAuthEvent('Profile created successfully', { email: newProfile.email });

          const userObj = profileToUser(newProfile);
          setUser(userObj);
          setIsGuest(false);

          setIsLoading(false);
          return { success: true, ...(returnNeedsConfirmation && { needsEmailConfirmation: true, hadSession: true }) };
        } catch (profileErr) {
          logAuthEvent('Profile creation error', null, profileErr);
          setIsLoading(false);
          return { 
            success: false, 
            error: 'Failed to create user profile. Please try again.' 
          };
        }
      } else {
        // No session: set minimal user and unverified so guard can redirect to verify-email; return flag so inline auth can show "check your email" if still visible.
        logAuthEvent('Email confirmation required (no session), redirecting to verify-email screen');
        setUser(authUserToMinimalUser(data.user));
        setIsGuest(false);
        setIsEmailVerified(false);
        setIsLoading(false);
        return { success: true, needsEmailConfirmation: true };
      }
      
    } catch (error) {
      logAuthEvent('Sign up unexpected error', null, error);
      setIsLoading(false);
      return { 
        success: false, 
        error: 'An unexpected error occurred. Please try again.' 
      };
    }
  }, []);

  /** Sign out: clear Supabase session and local user/guest state. Clears state even if Supabase call fails. */
  const signOut = useCallback(async () => {
    try {
      logAuthEvent('Sign out initiated');
      invalidateAllCache();
      const { error } = await supabase.auth.signOut();

      if (error) {
        logAuthEvent('Sign out error', null, error);
        return;
      }

      setUser(null);
      setIsGuest(false);
      clearSentryUser();
      logAuthEvent('Sign out successful');
    } catch (error) {
      logAuthEvent('Sign out error', null, error);
      setUser(null);
      setIsGuest(false);
      clearSentryUser();
    }
  }, []);

  /** Update profile (name, username, description, picture). If email is changed, Supabase may send confirmation to new address; we return emailConfirmationSent and do not update profile email until user confirms. */
  const updateProfile = useCallback(async (data: UpdateProfileData): Promise<{ success: boolean; error?: string; emailConfirmationSent?: boolean }> => {
    try {
      if (!user) {
        return { success: false, error: 'No user logged in' };
      }
      logAuthEvent('Profile update attempt', { userId: user.id });

      // Keep update payload aligned with the generated Supabase profiles Update type.
      const updates: TablesUpdate<'profiles'> = {};
      if (data.firstName !== undefined) updates.first_name = data.firstName.trim();
      if (data.lastName !== undefined) updates.last_name = data.lastName.trim();
      if (data.displayName !== undefined) updates.display_name = data.displayName.trim();
      if (data.username !== undefined) updates.username = data.username.trim();
      if (data.description !== undefined) updates.description = data.description.trim();
      if (data.profilePicture !== undefined) updates.profile_picture = data.profilePicture;

      const { data: updatedProfile, error } = await (supabase
        .from('profiles')
        .update(updates)
        .eq('id', user.id)
        .select('id, email, username, display_name, first_name, last_name, full_name, profile_picture, description, created_at, updated_at')
        .single() as unknown as Promise<{ data: Profile | null; error: { message: string } }>);

      if (error) {
        logAuthEvent('Profile update failed', null, error);
        if (isUsernameTakenError(error)) {
          return {
            success: false,
            error: USERNAME_TAKEN_ERROR,
          };
        }
        return { 
          success: false, 
          error: `Failed to update profile: ${error.message}` 
        };
      }

      if (!updatedProfile) {
        logAuthEvent('Profile update no data returned', { userId: user.id });
        return { 
          success: false, 
          error: 'Failed to update profile - no data returned' 
        };
      }

      // Update email if requested. Supabase may require confirmation; redirect goes to our verify-email deep link.
      if (data.email !== undefined && data.email.trim() !== user.email) {
        const newEmail = data.email.trim();
        logAuthEvent('UpdateProfile email change requested', { newEmail });
        const verifyEmailRedirect =
          Platform.OS === 'web' ? AUTH_VERIFY_EMAIL_REDIRECT : NATIVE_VERIFY_EMAIL_REDIRECT;
        const { data: updateUserData, error: emailError } = await supabase.auth.updateUser(
          { email: newEmail },
          { emailRedirectTo: verifyEmailRedirect },
        );

        if (emailError) {
          logAuthEvent('UpdateProfile email update failed', null, emailError);
          setUser(profileToUser(updatedProfile));
          return {
            success: false,
            error: `Profile updated but email change failed: ${emailError.message}`,
          };
        }

        // When "Confirm email" is enabled, auth keeps the old email until the user clicks the link.
        const authEmailNow = updateUserData?.user?.email ?? '';
        if (authEmailNow === newEmail) {
          // No confirmation required (or already confirmed); persist new email to profile and state.
          const { error: profileEmailError } = await supabase
            .from('profiles')
            .update({ email: newEmail })
            .eq('id', user.id);
          if (profileEmailError) {
            logAuthEvent('UpdateProfile profile email sync failed', null, profileEmailError);
          }
          updatedProfile.email = newEmail;
        } else {
          // Confirmation email sent; do not change profile email or UI until user confirms.
          logAuthEvent('Email change confirmation sent', { newEmail });
          setUser(profileToUser(updatedProfile));
          return { success: true, emailConfirmationSent: true };
        }
      }

      logAuthEvent('Profile updated successfully', { email: updatedProfile.email });

      // Update local user state
      setUser(profileToUser(updatedProfile));

      return { success: true };
    } catch (error) {
      logAuthEvent('Profile update error', null, error);
      return { 
        success: false, 
        error: 'An unexpected error occurred while updating profile' 
      };
    }
  }, [user]);

  /** Send password-reset email. Link opens app at reset-password (path must match Expo route /reset-password to avoid 404). On native uses custom scheme so the app opens and receives the hash; on web uses HTTPS. */
  const resetPassword = useCallback(async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const normalizedEmail = normalizeEmail(email);
      logAuthEvent('Password reset requested', { email: normalizedEmail });
      const redirectTo =
        Platform.OS === 'web' ? AUTH_RESET_PASSWORD_REDIRECT : NATIVE_RESET_PASSWORD_REDIRECT;
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });
      
      if (error) {
        logAuthEvent('Password reset failed', null, error);
        return { 
          success: false, 
          error: error.message || 'Failed to send password reset email. Please try again.' 
        };
      }
      
      logAuthEvent('Password reset email sent', { email: normalizedEmail });
      return { success: true };
    } catch (error) {
      logAuthEvent('Password reset unexpected error', null, error);
      return { 
        success: false, 
        error: 'An unexpected error occurred. Please try again.' 
      };
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      // Caller must have a valid session (e.g. from reset-password link); no current-password check.
      logAuthEvent('Update password requested');
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        logAuthEvent('Update password failed', null, error);
        return { success: false, error: error.message };
      }
      logAuthEvent('Password updated successfully');
      return { success: true };
    } catch (error) {
      logAuthEvent('Update password unexpected error', null, error);
      return {
        success: false,
        error: 'An unexpected error occurred. Please try again.',
      };
    }
  }, []);

  /** Verify current password via signIn, then update to new password. Returns CURRENT_PASSWORD_INVALID for wrong current password. */
  const changePassword = useCallback(async (currentPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!user?.email) {
        return { success: false, error: 'No email associated with this account.' };
      }
      logAuthEvent('Change password requested');
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (signInError) {
        logAuthEvent('Change password: current password verification failed', null, signInError);
        return { success: false, error: 'CURRENT_PASSWORD_INVALID' };
      }
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) {
        logAuthEvent('Change password: update failed', null, updateError);
        return { success: false, error: updateError.message };
      }
      logAuthEvent('Password changed successfully');
      return { success: true };
    } catch (error) {
      logAuthEvent('Change password unexpected error', null, error);
      return {
        success: false,
        error: 'An unexpected error occurred. Please try again.',
      };
    }
  }, [user?.email]);

  /** Resend signup verification email. Link opens app at /verify-email?context=confirm; handleAuthDeepLinkUrl sets session from hash. */
  const resendVerificationEmail = useCallback(async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const normalizedEmail = normalizeEmail(email);
      logAuthEvent('Resend verification email requested', { email: normalizedEmail });
      const verifyEmailConfirmRedirect =
        Platform.OS === 'web' ? AUTH_VERIFY_EMAIL_CONFIRM_REDIRECT : NATIVE_VERIFY_EMAIL_CONFIRM_REDIRECT;
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
        options: {
          emailRedirectTo: verifyEmailConfirmRedirect,
        },
      });
      
      if (error) {
        logAuthEvent('Resend verification email failed', null, error);
        
        // Provide user-friendly error messages
        if (error.message.includes('already confirmed') || error.message.includes('already verified')) {
          return { 
            success: false, 
            error: 'This email is already verified. You can sign in now.' 
          };
        } else if (error.message.includes('not found') || error.message.includes('does not exist')) {
          return { 
            success: false, 
            error: 'No account found with this email address. Please sign up first.' 
          };
        }
        
        return { 
          success: false, 
          error: error.message || 'Failed to send verification email. Please try again.' 
        };
      }
      
      logAuthEvent('Verification email resent', { email: normalizedEmail });
      return { success: true };
    } catch (error) {
      logAuthEvent('Resend verification email unexpected error', null, error);
      return { 
        success: false, 
        error: 'An unexpected error occurred. Please try again.' 
      };
    }
  }, []);

  /** Checks whether a username already exists in profiles (case-insensitive via normalization). */
  const checkUsernameAvailability = useCallback(
    async (username: string): Promise<{ available: boolean; error?: string }> => {
      try {
        const normalizedUsername = username.toLowerCase().trim();
        if (!normalizedUsername) return { available: false, error: 'Username is required' };
        const { data, error } = await (supabase
          .from('profiles')
          .select('id')
          .eq('username', normalizedUsername)
          .maybeSingle() as unknown as Promise<{ data: { id: string } | null; error: { message: string } | null }>);
        if (error) {
          logAuthEvent('Username availability check failed', null, error);
          return { available: false, error: error.message || 'Failed to check username availability' };
        }
        return { available: !data };
      } catch (error) {
        logAuthEvent('Username availability check error', null, error);
        return { available: false, error: 'Failed to check username availability' };
      }
    },
    [],
  );

  /** Set session from verification URL (hash with access_token/refresh_token). Used when user pastes link or in-app verification flow. */
  const verifyEmailWithToken = useCallback(async (url: string): Promise<{ success: boolean; error?: string }> => {
    try {
      logAuthEvent('Manual email verification with URL', { url: url.substring(0, 50) + '...' });
      // Parse hash: #access_token=...&refresh_token=...&expires_at=...
      const urlObj = new URL(url);
      const hashParams = new URLSearchParams(urlObj.hash.substring(1));
      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token');
      // expires_at in hash reserved for future token expiry checks
      void hashParams.get('expires_at');
      
      if (!accessToken) {
        return { 
          success: false, 
          error: 'No access token found in URL. Please check the verification link.' 
        };
      }
      
      // Set the session using the tokens from the URL
      const { data, error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken || '',
      });
      
      if (error) {
        logAuthEvent('Email verification failed', null, error);
        return { 
          success: false, 
          error: error.message || 'Invalid or expired verification token. Please request a new verification email.' 
        };
      }
      
      if (data?.user) {
        // Check if email is now verified
        const emailVerified = !!data.user.email_confirmed_at;
        setIsEmailVerified(emailVerified);
        
        if (emailVerified) {
          logAuthEvent('Email verified successfully', { userId: data.user.id });
          
          // Fetch profile if it exists
          const { data: profile } = await (supabase
            .from('profiles')
            .select('*')
            .eq('id', data.user.id)
            .maybeSingle() as unknown as Promise<{ data: Profile | null; error: any }>);
          
          if (profile) {
            setUser(profileToUser(profile));
            setIsGuest(false);
          } else {
            // Profile might not exist yet if email verification happened before profile creation
            // This is OK - user can complete signup
          }
          
          return { success: true };
        } else {
          return { 
            success: false, 
            error: 'Session created but email is still not verified.' 
          };
        }
      }
      
      return { 
        success: false, 
        error: 'Verification completed but no user data returned.' 
      };
    } catch (error) {
      logAuthEvent('Email verification unexpected error', null, error);
      return { 
        success: false, 
        error: 'An unexpected error occurred. Please try again.' 
      };
    }
  }, []);

  const setGuestMode = useCallback((guest: boolean) => {
    setIsGuest(guest);
    if (guest) {
      setUser(null);
      setIsEmailVerified(false);
    }
  }, []);

  /**
   * Calls the delete-account Edge Function (removes all user data and auth user),
   * then signs out locally. The Edge Function handles storage and DB cascades.
   */
  const deleteAccount = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!user) {
        return { success: false, error: 'No user logged in' };
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        return { success: false, error: 'No session' };
      }
      const { data, error } = await supabase.functions.invoke('delete-account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (error) {
        const parsed = await parseDeleteAccountErrorBodyAsync(error);
        if (parsed) {
          logAuthEvent('Delete account invoke error', parsed.step ? { step: parsed.step } : null, { message: parsed.error });
          return { success: false, error: parsed.error };
        }
        logAuthEvent('Delete account invoke error', null, error);
        return { success: false, error: error.message };
      }
      const result = data as { success?: boolean; error?: string; step?: string } | null;
      // Edge Function returns { success, error?, step? }; step is for debugging.
      if (result && !result.success) {
        return { success: false, error: result.error ?? 'Delete account failed' };
      }
      logAuthEvent('Delete account success', { userId: user.id });
      setUser(null);
      setIsGuest(false);
      setIsEmailVerified(false);
      await supabase.auth.signOut();
      return { success: true };
    } catch (err) {
      const parsed = await parseDeleteAccountErrorBodyAsync(err);
      if (parsed) {
        logAuthEvent('Delete account error', parsed.step ? { step: parsed.step } : null, { message: parsed.error });
        return { success: false, error: parsed.error };
      }
      logAuthEvent('Delete account error', null, err);
      return {
        success: false,
        error: err instanceof Error ? err.message : 'An unexpected error occurred',
      };
    }
  }, [user]);

  // Stable callbacks for inline arrows that were previously recreated every render.
  const setSessionFromAuthUrl = useCallback(
    (url: string) => handleAuthDeepLinkUrl(url),
    [],
  );
  const clearOpenedVerifyEmailWithoutHash = useCallback(
    () => setOpenedVerifyEmailWithoutHash(false),
    [],
  );
  const clearPendingDeepLinkHref = useCallback(
    () => setPendingDeepLinkHref(null),
    [],
  );

  // Memoize provider value so consumers only re-render when deps actually change.
  const value: AuthContextType = useMemo(
    () => ({
      user,
      isLoading,
      isEmailVerified,
      signIn,
      signUp,
      signOut,
      updateProfile,
      resetPassword,
      updatePassword,
      changePassword,
      resendVerificationEmail,
      checkUsernameAvailability,
      verifyEmailWithToken,
      setSessionFromAuthUrl,
      deleteAccount,
      isGuest,
      setGuestMode,
      openedVerifyEmailWithoutHash,
      clearOpenedVerifyEmailWithoutHash,
      pendingDeepLinkHref,
      clearPendingDeepLinkHref,
    }),
    [
      user,
      isLoading,
      isEmailVerified,
      signIn,
      signUp,
      signOut,
      updateProfile,
      resetPassword,
      updatePassword,
      changePassword,
      resendVerificationEmail,
      checkUsernameAvailability,
      verifyEmailWithToken,
      setSessionFromAuthUrl,
      deleteAccount,
      isGuest,
      setGuestMode,
      openedVerifyEmailWithoutHash,
      clearOpenedVerifyEmailWithoutHash,
      pendingDeepLinkHref,
      clearPendingDeepLinkHref,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
