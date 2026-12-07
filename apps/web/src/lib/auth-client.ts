import { createAuthClient } from 'better-auth/react';
import { twoFactorClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  plugins: [twoFactorClient({ onTwoFactorRedirect: () => window.location.assign('/sign-in/two-factor') })],
});
