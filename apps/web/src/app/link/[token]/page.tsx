import type { Metadata } from 'next';
import { peekAccessLink } from '@fc/league';
import { db } from '@/lib/db';
import { MIN_PASSWORD_LENGTH } from '@/lib/password';
import { SetPasswordForm } from './set-password-form';

export const dynamic = 'force-dynamic';
// Keep the token out of Referer headers and search engines.
export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } };

export default async function LinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await peekAccessLink(db, token);
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      {link ? (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{link.purpose === 'invite' ? 'Welcome to the league' : 'Set a new password'}</h1>
            <p className="mt-1 text-sm text-zinc-500">
              {link.purpose === 'invite' ? 'Create your password for ' : 'New password for '}
              <span className="font-medium text-zinc-800 dark:text-zinc-200">{link.email}</span>.
              {link.purpose === 'reset' && ' This signs you out everywhere and turns off two-factor, which you can set up again.'}
            </p>
          </div>
          <SetPasswordForm token={token} email={link.email} askName={link.purpose === 'invite'} minLength={MIN_PASSWORD_LENGTH} />
        </>
      ) : (
        <div>
          <h1 className="text-2xl font-semibold">Link not valid</h1>
          <p className="mt-1 text-sm text-zinc-500">It has expired or was already used. Ask the commissioner for a new one.</p>
        </div>
      )}
    </main>
  );
}
