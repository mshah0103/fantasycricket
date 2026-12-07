'use client';
import { useState } from 'react';
import { authClient } from '@/lib/auth-client';
import { keep } from '@/lib/keep-form';

export const field = 'rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900';
export const primary = 'rounded-lg bg-zinc-900 px-4 py-3 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900';

export function SignInForm() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(form: FormData) {
    setBusy(true);
    setErr(null);
    const res = await authClient.signIn.email({
      email: String(form.get('email')),
      password: String(form.get('password')),
      rememberMe: form.get('remember') === 'on',
    });
    if (res.error) {
      setBusy(false);
      // Same message for an unknown email and a wrong password, so the form doesn't reveal who has an account.
      return setErr(res.error.status === 429 ? (res.error.message ?? 'Too many attempts. Wait a minute and try again.') : 'Wrong email or password.');
    }
    // With two-factor on, the client plugin has already sent the browser to /sign-in/two-factor.
    if (!(res.data && 'twoFactorRedirect' in res.data && res.data.twoFactorRedirect)) window.location.assign('/');
  }

  return (
    <form onSubmit={keep(submit)} className="flex flex-col gap-3">
      <input name="email" type="email" autoComplete="username" placeholder="Email" required className={field} />
      <input name="password" type="password" autoComplete="current-password" placeholder="Password" required className={field} />
      <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
        <input name="remember" type="checkbox" defaultChecked /> Keep me signed in on this device
      </label>
      <button disabled={busy} className={primary}>{busy ? 'Signing in…' : 'Sign in'}</button>
      {err && <p className="text-sm text-red-600">{err}</p>}
    </form>
  );
}
