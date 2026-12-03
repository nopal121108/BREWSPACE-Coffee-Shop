import crypto from 'node:crypto';

/**
 * Password utilities for the legacy `users` table in Supabase.
 *
 * The table historically stored some passwords as plain text (admin/kasir seed)
 * and others as PBKDF2 hashes (kasir2 / users created by the app). Both formats
 * are verified here so existing accounts keep working, and plain-text hashes are
 * upgraded to PBKDF2 on the next successful login.
 */
export function hashPassword(password: string, salt: string | null = null) {
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

export function isPbkdf2Hash(hash?: string | null, salt?: string | null) {
  return Boolean(hash && salt && hash.length === 128);
}

export function verifyPassword(password: string, hash: string | null | undefined, salt: string | null | undefined) {
  if (!hash) return false;

  if (!isPbkdf2Hash(hash, salt)) {
    // Legacy seed rows stored the password directly in password_hash.
    // Compare in constant time to avoid a trivial timing side-channel.
    const a = Buffer.from(String(hash));
    const b = Buffer.from(String(password));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const verifyHash = crypto.pbkdf2Sync(password, salt as string, 10000, 64, 'sha512').toString('hex');
  const a = Buffer.from(verifyHash, 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
