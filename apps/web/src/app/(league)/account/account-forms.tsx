'use client';
import { useState } from 'react';
import QRCode from 'qrcode';
import { authClient } from '@/lib/auth-client';
import { keep } from '@/lib/keep-form';

const input = 'min-w-0 rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950';
const button = 'rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900';

function Note({ ok, err }: { ok?: string | null; err?: string | null }) {
  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (ok) return <p className="text-sm text-emerald-600">{ok}</p>;
  return null;
}

export function ChangePasswordForm({ minLength }: { minLength: number }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  async function submit(form: FormData) {
    const newPassword = String(form.get('newPassword'));
    if (newPassword !== String(form.get('confirm'))) return setMsg({ err: "The two new passwords don't match." });
    setBusy(true);
    const res = await authClient.changePassword({
      currentPassword: String(form.get('currentPassword')),
      newPassword,
      revokeOtherSessions: true,
    });
    setBusy(false);
    setMsg(res.error ? { err: res.error.message ?? 'Could not change the password.' } : { ok: 'Password changed. Your other devices are signed out.' });
  }

  return (
    <form onSubmit={keep(submit)} className="flex flex-col gap-2">
      <input name="currentPassword" type="password" autoComplete="current-password" required placeholder="Current password" className={input} />
      <input name="newPassword" type="password" autoComplete="new-password" minLength={minLength} maxLength={128} required placeholder={`New password (${minLength}+ characters)`} className={input} />
      <input name="confirm" type="password" autoComplete="new-password" minLength={minLength} maxLength={128} required placeholder="New password again" className={input} />
      <button disabled={busy} className={`${button} self-start`}>{busy ? 'Saving…' : 'Change password'}</button>
      <Note ok={msg.ok} err={msg.err} />
    </form>
  );
}

export function TwoFactorSettings({ enabled }: { enabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ qr: string; secret: string; backupCodes: string[] } | null>(null);
  const [done, setDone] = useState(false);

  async function start(form: FormData) {
    setBusy(true);
    setErr(null);
    const res = await authClient.twoFactor.enable({ password: String(form.get('password')) });
    setBusy(false);
    if (res.error || !res.data || res.data.method !== 'totp') return setErr(res.error?.message ?? 'Could not start two-factor setup.');
    const uri = res.data.totpURI;
    const secret = new URL(uri).searchParams.get('secret') ?? '';
    setSetup({ qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }), secret, backupCodes: res.data.backupCodes });
  }

  async function confirm(form: FormData) {
    setBusy(true);
    setErr(null);
    const res = await authClient.twoFactor.verifyTotp({ code: String(form.get('code')).replace(/\s+/g, '') });
    setBusy(false);
    if (res.error) return setErr(res.error.message ?? 'That code is not right. Check the time on your phone and try again.');
    setDone(true);
  }

  async function turnOff(form: FormData) {
    setBusy(true);
    setErr(null);
    const res = await authClient.twoFactor.disable({ password: String(form.get('password')) });
    setBusy(false);
    if (res.error) return setErr(res.error.message ?? 'Could not turn off two-factor.');
    window.location.reload();
  }

  if (done) {
    return <p className="text-sm text-emerald-600">Two-factor is on. You'll be asked for a code each time you sign in.</p>;
  }

  if (enabled) {
    return (
      <form onSubmit={keep(turnOff)} className="flex flex-col gap-2">
        <p className="text-sm text-zinc-500">On. Sign-in asks for a code from your authenticator app.</p>
        <div className="flex gap-2">
          <input name="password" type="password" autoComplete="current-password" required placeholder="Password" className={`${input} flex-1`} />
          <button disabled={busy} className="rounded-lg border border-red-300 px-3 py-2 text-sm text-red-600">Turn off</button>
        </div>
        <Note err={err} />
      </form>
    );
  }

  if (setup) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p>1. Scan this with an authenticator app (1Password, Google Authenticator, Authy, Aegis…).</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt="Two-factor QR code" width={220} height={220} className="rounded bg-white p-1" />
        <p className="text-zinc-500">
          Can't scan? Enter this key: <code className="break-all font-mono">{setup.secret}</code>
        </p>
        <p>2. Save these backup codes somewhere safe. Each one works once if you lose your phone.</p>
        <pre className="rounded-lg bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-800">{setup.backupCodes.join('\n')}</pre>
        <form onSubmit={keep(confirm)} className="flex gap-2">
          <input name="code" required inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" className={`${input} flex-1`} />
          <button disabled={busy} className={button}>3. Confirm</button>
        </form>
        <Note err={err} />
      </div>
    );
  }

  return (
    <form onSubmit={keep(start)} className="flex flex-col gap-2">
      <p className="text-sm text-zinc-500">Off. Turn it on to require a code from an authenticator app at sign-in, on top of your password.</p>
      <div className="flex gap-2">
        <input name="password" type="password" autoComplete="current-password" required placeholder="Password" className={`${input} flex-1`} />
        <button disabled={busy} className={button}>Set up</button>
      </div>
      <Note err={err} />
    </form>
  );
}
