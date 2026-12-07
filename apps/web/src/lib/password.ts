import { hash, verify } from '@node-rs/argon2';
import { isPasswordCompromised } from 'better-auth/plugins/haveibeenpwned';

/**
 * Argon2id (RFC 9106), above the OWASP minimum (19 MiB, t=2): 64 MiB of memory, 3 passes, 1 lane.
 * About 100 ms per hash on a small server. Each hash carries its own salt and parameters, so these can be
 * raised later and old hashes still verify.
 */
export const ARGON2_OPTIONS = { algorithm: 2 /* Algorithm.Argon2id (a const enum) */, memoryCost: 65536, timeCost: 3, parallelism: 1 } as const;

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword({ hash: stored, password }: { hash: string; password: string }): Promise<boolean> {
  if (!stored.startsWith('$argon2')) return false;
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

/**
 * NIST SP 800-63B rules: length over composition, and no password known from breaches (checked with Have I
 * Been Pwned's k-anonymity API, which only ever sees the first 5 hex characters of the SHA-1). If that
 * service is unreachable the check is skipped rather than blocking sign-up.
 */
export async function passwordProblem(password: string, email: string): Promise<string | null> {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters. A few random words works well.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (password.trim().toLowerCase() === email.trim().toLowerCase()) return "Don't use your email as your password.";
  try {
    if (await isPasswordCompromised(password)) return 'That password has appeared in a data breach. Pick a different one.';
  } catch (e) {
    console.warn('[auth] breached-password check unavailable, skipped:', (e as Error).message);
  }
  return null;
}
