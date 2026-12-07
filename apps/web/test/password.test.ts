import { describe, it, expect, vi } from 'vitest';

vi.mock('better-auth/plugins/haveibeenpwned', () => ({ isPasswordCompromised: vi.fn(async (p: string) => p === 'correct horse battery staple') }));
const { hashPassword, verifyPassword, passwordProblem } = await import('../src/lib/password');

describe('passwords', () => {
  it('hash with Argon2id (64 MiB, t=3) and verify', async () => {
    const h = await hashPassword('a long passphrase here');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(await verifyPassword({ hash: h, password: 'a long passphrase here' })).toBe(true);
    expect(await verifyPassword({ hash: h, password: 'a long passphrase herE' })).toBe(false);
    expect(await verifyPassword({ hash: 'scrypt:abc', password: 'x' })).toBe(false);
  });

  it('enforce length, not-the-email, and the breach list', async () => {
    expect(await passwordProblem('short', 'a@x.com')).toMatch(/at least 12/);
    expect(await passwordProblem('x'.repeat(129), 'a@x.com')).toMatch(/at most 128/);
    expect(await passwordProblem('Someone@Example.com', 'someone@example.com')).toMatch(/email/);
    expect(await passwordProblem('correct horse battery staple', 'a@x.com')).toMatch(/breach/);
    expect(await passwordProblem('plenty long and fresh', 'a@x.com')).toBeNull();
  });
});
