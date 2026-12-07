'use client';
import { useState, useTransition } from 'react';
import { keep } from '@/lib/keep-form';
import { field, primary } from '../../sign-in/sign-in-form';
import { setPasswordAction } from './actions';

export function SetPasswordForm({ token, email, askName, minLength }: { token: string; email: string; askName: boolean; minLength: number }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // onSubmit rather than a form action, so a refused password doesn't wipe the name field.
  const submit = (form: FormData) => start(async () => setError(await setPasswordAction(null, form)));
  return (
    <form onSubmit={keep(submit)} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {/* Lets password managers save the login under the right email. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      {askName && <input name="name" placeholder="Your name" maxLength={60} required autoComplete="name" className={field} />}
      <input name="password" type="password" autoComplete="new-password" minLength={minLength} maxLength={128} required placeholder={`New password (${minLength}+ characters)`} className={field} />
      <input name="confirm" type="password" autoComplete="new-password" minLength={minLength} maxLength={128} required placeholder="Same password again" className={field} />
      <p className="text-xs text-zinc-500">A passphrase of a few random words is strong and easy to type. Passwords found in known data breaches are refused.</p>
      <button disabled={pending} className={primary}>{pending ? 'Saving…' : 'Save password'}</button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
