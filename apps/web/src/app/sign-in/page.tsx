import { SignInForm } from './sign-in-form';

const MESSAGES: Record<string, string> = {
  not_invited: "That account isn't on the league's member list. Ask the commissioner to invite your email.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error, ok } = await searchParams;
  const message = error ? (MESSAGES[error] ?? MESSAGES.not_invited) : null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-2xl font-semibold">Fantasy Cricket</h1>
        <p className="mt-1 text-sm text-zinc-500">Private league. Invite only.</p>
      </div>
      {message && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{message}</p>}
      {ok === 'password_set' && (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Password saved. Sign in with it below.</p>
      )}
      <SignInForm />
      <DemoAccounts />
      <p className="text-xs text-zinc-500">
        New here or forgot your password? Ask the commissioner for a sign-in link.
      </p>
    </main>
  );
}

/**
 * Only in the local demo (docker-compose.demo.yml sets FC_DEMO=1): the made-up accounts and their shared password.
 * Never set FC_DEMO on the real league.
 */
function DemoAccounts() {
  if (process.env.FC_DEMO !== '1') return null;
  const emails = (process.env.FC_DEMO_ACCOUNTS ?? '').split(',').filter(Boolean);
  return (
    <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <p className="font-medium">Demo league</p>
      <p className="mt-1">
        Password for every account: <code className="font-mono">{process.env.DEMO_PASSWORD}</code>
      </p>
      <ul className="mt-1 font-mono text-xs">
        {emails.map((e, i) => (
          <li key={e}>
            {e}
            {i === 0 ? ' (commissioner)' : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
