import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';
import type { Database, Tables } from './supabase-types';

// Supabase configuration
// Load from environment variables - these should be set in your .env file
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

// Validate environment variables
if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes('YOUR_SUPABASE')) {
  console.error('❌ Missing or invalid Supabase credentials!');
  console.error('SUPABASE_URL:', SUPABASE_URL ? `${SUPABASE_URL.substring(0, 20)}...` : 'MISSING');
  console.error('SUPABASE_ANON_KEY:', SUPABASE_ANON_KEY ? `${SUPABASE_ANON_KEY.substring(0, 20)}...` : 'MISSING');
  console.error('Please set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in your .env file');
  console.error('Platform:', Platform.OS);
  console.error('Note: After creating/updating .env, you may need to rebuild the native app');
} else if (process.env.NODE_ENV !== 'test') {
  console.log('✅ Supabase credentials loaded');
  console.log('SUPABASE_URL:', SUPABASE_URL.substring(0, 30) + '...');
}

// Create a custom storage adapter that works with React Native
const customStorage = {
  getItem: async (key: string) => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        return window.localStorage.getItem(key);
      }
      return null;
    }
    return AsyncStorage.getItem(key);
  },
  setItem: async (key: string, value: string) => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(key, value);
      }
      return;
    }
    return AsyncStorage.setItem(key, value);
  },
  removeItem: async (key: string) => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(key);
      }
      return;
    }
    return AsyncStorage.removeItem(key);
  },
};

// Validate URL format before creating client
if (SUPABASE_URL && !SUPABASE_URL.startsWith('http')) {
  console.error('❌ Invalid Supabase URL format! Must start with http:// or https://');
  console.error('Current URL:', SUPABASE_URL);
}

// Create typed Supabase client
export const supabase: SupabaseClient<Database> = createClient<Database>(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    auth: {
      storage: customStorage as any,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);

// Convenience type aliases (generated supabase-types only exports Tables<>). Import these from ./supabase, not from supabase-types.
export type { Database };
export type Profile = Tables<'profiles'>;

