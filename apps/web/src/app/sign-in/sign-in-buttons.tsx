'use client';
import { useState } from 'react';
import { authClient } from '@/lib/auth-client';

export function SignInButtons({ devPasswordLogin }: { devPasswordLogin: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function google() {
    setBusy(true);
    await authClient.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/sign-in?error=not_invited' });
  }

  async function dev(form: FormData) {
    setErr(null);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    const res = await authClient.signIn.email({ email, password });
    if (res.error) {
      const up = await authClient.signUp.email({ email, password, name: email.split('@')[0]! });
      if (up.error) return setErr('Not invited, or wrong password.');
    }
    window.location.href = '/';
  }

  return (
    <div className="flex flex-col gap-4">
      <button
        onClick={google}
        disabled={busy}
        className="rounded-lg bg-zinc-900 px-4 py-3 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
      >
        {busy ? 'Redirecting…' : 'Continue with Google'}
      </button>
      {devPasswordLogin && (
        <form action={dev} className="flex flex-col gap-2 rounded-lg border border-dashed border-amber-500 p-3 text-sm">
          <p className="text-amber-600">Development sign-in (invited emails only)</p>
          <input name="email" type="email" placeholder="email" required className="rounded border px-2 py-1 dark:bg-zinc-900" />
          <input name="password" type="password" placeholder="password (8+ chars)" required minLength={8} className="rounded border px-2 py-1 dark:bg-zinc-900" />
          <button className="rounded bg-amber-500 px-2 py-1 font-medium text-black">Sign in</button>
          {err && <p className="text-red-600">{err}</p>}
        </form>
      )}
    </div>
  );
}
