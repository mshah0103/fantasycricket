import 'server-only';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { account, session, user, verification } from '@fc/db';
import { allowlistHooks } from './allowlist';
import { db } from './db';

/**
 * Email + password exists only for local development without Google (FC_DEV_PASSWORD_LOGIN=1, never in
 * production). The allowlist hooks still apply, so only invited emails can use it.
 */
export const devPasswordLogin = process.env.FC_DEV_PASSWORD_LOGIN === '1' && process.env.NODE_ENV !== 'production';

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification } }),
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      prompt: 'select_account',
    },
  },
  emailAndPassword: { enabled: devPasswordLogin },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  databaseHooks: allowlistHooks(db),
  plugins: [nextCookies()],
});
