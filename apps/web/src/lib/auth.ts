import 'server-only';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { account, session, twoFactor as twoFactorTable, user, verification } from '@fc/db';
import { allowlistHooks } from './allowlist';
import { db } from './db';
import { clearFailures, lockedUntil, recordFailure } from './lockout';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblem, verifyPassword } from './password';

const LOCKED_MESSAGE = 'Too many wrong passwords. Try again in 15 minutes, or ask the commissioner for a reset link.';

/**
 * Local accounts only (docs/security.md). Email + Argon2id password, optional TOTP, invite-only:
 * - Accounts are created by one-time links the commissioner hands out (`/link/<token>`), never by the public
 *   sign-up endpoint, which is turned off. The allowlist hooks also refuse any non-member user or session.
 * - Sign-in is rate limited per IP (5 a minute) and locked per email after 10 failures in 15 minutes.
 */
export const auth = betterAuth({
  appName: 'Fantasy Cricket',
  database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification, twoFactor: twoFactorTable } }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    password: { hash: hashPassword, verify: verifyPassword },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 14, // two weeks, extended while in use
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: process.env.NODE_ENV === 'production' || process.env.FC_RATE_LIMIT === '1',
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 60, max: 5 },
      '/two-factor/*': { window: 60, max: 5 },
      '/change-password': { window: 60, max: 5 },
    },
  },
  advanced: {
    // The app is only public through the Cloudflare tunnel, which sets CF-Connecting-IP to the visitor's address.
    ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    useSecureCookies: (process.env.BETTER_AUTH_URL ?? '').startsWith('https://'),
    defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-in/email') {
        const email = typeof ctx.body?.email === 'string' ? ctx.body.email : '';
        if (email && (await lockedUntil(db, email))) throw new APIError('TOO_MANY_REQUESTS', { message: LOCKED_MESSAGE });
      }
      if (ctx.path === '/change-password') {
        const problem = await passwordProblem(String(ctx.body?.newPassword ?? ''), '');
        if (problem) throw new APIError('BAD_REQUEST', { message: problem });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return;
      const email = typeof ctx.body?.email === 'string' ? ctx.body.email : '';
      if (!email) return;
      const returned = ctx.context.returned;
      if (returned instanceof APIError) {
        if (returned.statusCode === 401 && (await recordFailure(db, email))) {
          throw new APIError('TOO_MANY_REQUESTS', { message: LOCKED_MESSAGE });
        }
      } else {
        await clearFailures(db, email);
      }
    }),
  },
  databaseHooks: allowlistHooks(db),
  plugins: [
    twoFactor({
      issuer: 'Fantasy Cricket',
      accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 15 * 60 },
    }),
    nextCookies(), // must stay last
  ],
});
