import { headers } from 'next/headers';
import { Card } from '@/components/card';
import { auth } from '@/lib/auth';
import { MIN_PASSWORD_LENGTH } from '@/lib/password';
import { getViewer } from '@/lib/viewer';
import { ChangePasswordForm, TwoFactorSettings } from './account-forms';

export default async function AccountPage() {
  const viewer = await getViewer();
  const s = await auth.api.getSession({ headers: await headers() });
  const twoFactorOn = Boolean((s?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled);
  return (
    <>
      <Card title="Account">
        <p className="text-sm text-zinc-500">
          Signed in as <span className="font-medium text-zinc-800 dark:text-zinc-200">{viewer.actor.email}</span>
        </p>
      </Card>
      <Card title="Password">
        <ChangePasswordForm minLength={MIN_PASSWORD_LENGTH} />
      </Card>
      <Card title="Two-factor sign-in">
        <TwoFactorSettings enabled={twoFactorOn} />
      </Card>
    </>
  );
}
