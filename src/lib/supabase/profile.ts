import type { SupabaseClient, User as SupabaseUser } from '@supabase/supabase-js';

export type UserRole = 'admin' | 'kasir';

export interface SupabaseProfile {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  status: 'active' | 'inactive';
  password_hash?: string | null;
  salt?: string | null;
  created_at?: string | null;
}

/**
 * Resolve an application profile from the Supabase `users` table.
 *
 * NOTE: the current Supabase project does not have a `profiles` table or an
 * `auth_user_id`/`email` column. Auth users are therefore linked to the legacy
 * `users` table by matching their email (or the part before `@`) to `username`
 * (for example admin@gmail.com -> username "admin").
 */
export async function findProfileByUsername(
  supabase: SupabaseClient,
  username: string
): Promise<SupabaseProfile | null> {
  const value = String(username || '').trim();
  if (!value) return null;

  const { data, error } = await supabase
    .from('users')
    .select('*')
    .ilike('username', value)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal membaca tabel users dari Supabase: ${error.message}`);
  }

  return (data as SupabaseProfile | null) || null;
}

export async function findProfileById(
  supabase: SupabaseClient,
  id: number
): Promise<SupabaseProfile | null> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', id)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal membaca profil pengguna dari Supabase: ${error.message}`);
  }

  return (data as SupabaseProfile | null) || null;
}

export async function resolveProfileForAuthUser(
  supabase: SupabaseClient,
  authUser: SupabaseUser
): Promise<SupabaseProfile | null> {
  const email = (authUser.email || '').trim().toLowerCase();
  const localPart = email.includes('@') ? email.split('@')[0] : '';
  const metadataUsername =
    typeof authUser.user_metadata?.username === 'string'
      ? authUser.user_metadata.username.trim()
      : '';

  const candidates = Array.from(
    new Set([email, localPart, metadataUsername].filter(Boolean))
  );

  for (const candidate of candidates) {
    const profile = await findProfileByUsername(supabase, candidate);
    if (profile) return profile;
  }

  return null;
}

export function toPublicUser(profile: SupabaseProfile) {
  return {
    id: profile.id,
    username: profile.username,
    fullName: profile.full_name,
    role: profile.role,
    status: profile.status,
  };
}
