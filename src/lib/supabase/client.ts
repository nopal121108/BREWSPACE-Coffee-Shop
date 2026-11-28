import { createBrowserClient } from '@supabase/ssr';
import { getSupabaseEnv } from './config';

/**
 * Creates a Supabase client for use in Client Components (browser environment).
 */
export function createClient() {
  const { supabaseUrl, supabaseKey } = getSupabaseEnv();
  return createBrowserClient(supabaseUrl, supabaseKey);
}
