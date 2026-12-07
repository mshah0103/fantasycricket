'use client';
import { useState, useTransition } from 'react';
import { accessLinkAction, type AccessLinkResult } from '@/app/(league)/actions';

/** Makes a one-time sign-in link for a member and shows it once, to copy into a private message. */
export function AccessLinkButton({ memberId, hasPassword }: { memberId: number; hasPassword: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<AccessLinkResult | null>(null);
  const [copied, setCopied] = useState(false);

  if (result && 'url' in result) {
    return (
      <div className="mt-1 flex w-full flex-col gap-1 rounded-lg bg-zinc-100 p-2 text-xs dark:bg-zinc-800">
        <p>
          {result.purpose === 'invite' ? 'Invite' : 'Password reset'} link for {result.email}. Works once, until{' '}
          {new Date(result.expiresAt).toLocaleString()}. Send it privately; anyone with it can set the password.
        </p>
        <div className="flex gap-2">
          <input readOnly value={result.url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded border px-2 py-1 font-mono dark:bg-zinc-900" />
          <button
            type="button"
            className="rounded bg-zinc-900 px-2 py-1 text-white dark:bg-white dark:text-zinc-900"
            onClick={async () => {
              await navigator.clipboard.writeText(result.url);
              setCopied(true);
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="text-zinc-500" onClick={() => setResult(null)}>Hide</button>
        </div>
      </div>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="text-zinc-600 hover:underline disabled:opacity-50 dark:text-zinc-300"
        onClick={() => start(async () => setResult(await accessLinkAction(memberId)))}
      >
        {hasPassword ? 'Reset link' : 'Invite link'}
      </button>
      {result && 'error' in result && <span className="text-red-600">{result.error}</span>}
    </span>
  );
}
