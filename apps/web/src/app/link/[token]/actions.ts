'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { LeagueError, peekAccessLink, redeemAccessLink } from '@fc/league';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { hashPassword, passwordProblem } from '@/lib/password';

export async function setPasswordAction(_prev: string | null, form: FormData): Promise<string | null> {
  const token = String(form.get('token') ?? '');
  const password = String(form.get('password') ?? '');
  if (password !== String(form.get('confirm') ?? '')) return "The two passwords don't match.";
  const link = await peekAccessLink(db, token);
  if (!link) return 'This link has expired or was already used. Ask the commissioner for a new one.';
  const problem = await passwordProblem(password, link.email);
  if (problem) return problem;

  let email: string;
  try {
    ({ email } = await redeemAccessLink(db, { token, passwordHash: await hashPassword(password), name: String(form.get('name') ?? '') }));
  } catch (e) {
    if (e instanceof LeagueError) return e.message;
    throw e;
  }
  // Sign straight in (the nextCookies plugin sets the session cookie on this response).
  try {
    await auth.api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch {
    redirect('/sign-in?ok=password_set');
  }
  redirect('/');
}
