'use client';
import { authClient } from '@/lib/auth-client';

export function SignOut() {
  return (
    <button
      className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
      onClick={async () => {
        await authClient.signOut();
        window.location.href = '/sign-in';
      }}
    >
      Sign out
    </button>
  );
}
