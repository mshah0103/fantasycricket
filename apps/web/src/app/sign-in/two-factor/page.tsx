'use client';
import { useState } from 'react';
import { authClient } from '@/lib/auth-client';
import { keep } from '@/lib/keep-form';
import { field, primary } from '../sign-in-form';

export default function TwoFactorPage() {
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(form: FormData) {
    setBusy(true);
    setErr(null);
    const code = String(form.get('code')).replace(/\s+/g, '');
    const res = backup ? await authClient.twoFactor.verifyBackupCode({ code }) : await authClient.twoFactor.verifyTotp({ code });
    if (res.error) {
      setBusy(false);
      return setErr(res.error.status === 401 && !res.error.message ? 'That code is not right.' : (res.error.message ?? 'That code is not right.'));
    }
    window.location.assign('/');
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-2xl font-semibold">Two-factor check</h1>
        <p className="mt-1 text-sm text-zinc-500">
          {backup ? 'Enter one of your backup codes. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}
        </p>
      </div>
      <form onSubmit={keep(submit)} className="flex flex-col gap-3">
        <input
          name="code"
          required
          autoFocus
          autoComplete="one-time-code"
          inputMode={backup ? 'text' : 'numeric'}
          pattern={backup ? undefined : '[0-9 ]{6,7}'}
          placeholder={backup ? 'Backup code' : '123456'}
          className={`${field} tracking-widest`}
        />
        <button disabled={busy} className={primary}>{busy ? 'Checking…' : 'Continue'}</button>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </form>
      <button onClick={() => setBackup(!backup)} className="text-left text-sm text-zinc-500 underline">
        {backup ? 'Use my authenticator app instead' : 'Lost your phone? Use a backup code'}
      </button>
    </main>
  );
}
