import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createMockSupabaseClient } from './mockSupabase';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

function isValidHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.hostname.includes('placeholder.supabase.co')
    );
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = isValidHttpUrl(rawUrl) && Boolean(rawAnonKey);

function initSupabaseClient(): SupabaseClient {
  if (isSupabaseConfigured && rawUrl && rawAnonKey) {
    try {
      return createClient(rawUrl, rawAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
        realtime: {
          params: {
            eventsPerSecond: 10,
          },
        },
      });
    } catch (err) {
      console.warn('Failed to initialize Supabase client; falling back to local store.', err);
    }
  } else {
    console.info(
      'Supabase environment variables not configured or invalid; running with local in-memory/localStorage data store.'
    );
  }

  return createMockSupabaseClient() as unknown as SupabaseClient;
}

export const supabase: SupabaseClient = initSupabaseClient();
