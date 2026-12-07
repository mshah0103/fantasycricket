import { devPasswordLogin } from '@/lib/auth';
import { SignInButtons } from './sign-in-buttons';

const MESSAGES: Record<string, string> = {
  not_invited: "That Google account isn't on the league's invite list. Ask the commissioner to invite your email.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error ? (MESSAGES[error] ?? MESSAGES.not_invited) : null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-2xl font-semibold">Fantasy Cricket</h1>
        <p className="mt-1 text-sm text-zinc-500">Private league. Invite only.</p>
      </div>
      {message && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{message}</p>}
      <SignInButtons devPasswordLogin={devPasswordLogin} />
    </main>
  );
}
