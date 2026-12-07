# Security

How sign-in, passwords and transport security work, and why. The short version: local accounts with Argon2id
passwords, invite-only, optional TOTP two-factor, lockouts, and TLS 1.3 with hybrid post-quantum key agreement
end to end through Cloudflare.

## Accounts are invite-only

- There is no public sign-up. Better Auth's sign-up endpoint is turned off (`disableSignUp`), and its database
  hooks refuse to create a user or a session for any email that is not a league member (`apps/web/src/lib/allowlist.ts`).
- The commissioner invites an email, then hands that member a **one-time link** (`/link/<token>`) from the Commish
  tab. The member picks a name and password there. Invite links last 7 days; reset links 24 hours. Making a new
  link voids the member's previous unused one, and removing a member voids theirs.
- Link tokens are 256 random bits. Only their SHA-256 is stored (`access_link.token_hash`), so a database leak
  doesn't hand out working links. The link page sends `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
- Removing a member ends their sessions at once, and every page re-checks membership on each request.

## Passwords

- Hashed with **Argon2id** (RFC 9106; the OWASP first choice) at 64 MiB memory, 3 passes, 1 lane, which is
  above OWASP's minimum (19 MiB, 2 passes). Each hash has its own random salt and records its parameters, so they
  can be raised later without breaking existing hashes. (`apps/web/src/lib/password.ts`)
- Rules follow NIST SP 800-63B: at least 12 characters, at most 128, any characters, no forced rotation, not the
  email, and not in a known breach. The breach check uses Have I Been Pwned's k-anonymity range API, which only ever
  receives the first 5 hex characters of the password's SHA-1, never the password. If it is unreachable the check is
  skipped and logged rather than blocking anyone.
- No email service exists, so "forgot password" is a **reset link from the commissioner**. Using it replaces the
  password, signs the member out everywhere, and turns off their two-factor (the same path covers a lost phone).
  Changing your own password under **Account** signs out your other devices.

## Brute force

- Per IP (Better Auth rate limiter, production only): 5 sign-in attempts a minute, 5 two-factor attempts a minute,
  100 requests a minute to other auth endpoints. The visitor's IP comes from Cloudflare's `CF-Connecting-IP`.
- Per account: 10 wrong passwords for one email within 15 minutes locks that email for 15 minutes
  (`login_throttle` table), which also stops a slow guessing run spread across many IPs.
- Two-factor codes lock after 5 wrong tries for 15 minutes.
- The sign-in form gives the same answer for an unknown email and a wrong password.

## Two-factor (optional, recommended for the commissioner)

TOTP (RFC 6238) with any authenticator app, from **Account → Two-factor sign-in**. Setup needs your password,
shows a QR code and 10 backup codes, and only turns on after you enter a working code. The TOTP secret and backup
codes are stored encrypted with `BETTER_AUTH_SECRET`.

## Sessions and the browser

- Session tokens are random (from a CSPRNG), stored server-side in Postgres, and sent in a cookie that is
  `HttpOnly`, `Secure` (with the `__Secure-` prefix), `SameSite=Lax` and signed with `BETTER_AUTH_SECRET`.
  Sessions last 14 days and extend while in use; unticking "keep me signed in" makes it a browser-session cookie.
- Better Auth checks the `Origin` of state-changing requests (CSRF), and Next.js server actions do the same.
- Every page sends HSTS (1 year), `X-Frame-Options: DENY` plus CSP `frame-ancestors 'none'` (no clickjacking),
  `nosniff`, a strict referrer policy, COOP, and a Permissions-Policy that turns off camera, mic and location.

## Transport and post-quantum cryptography

What "post-quantum" means here, and what actually matters:

- **Data in transit is the part a quantum computer threatens** ("harvest now, decrypt later": record TLS traffic
  today, break the key exchange later). The fix is post-quantum key agreement, and Cloudflare already does it:
  - Visitor ↔ Cloudflare edge: TLS 1.3 with the hybrid **X25519MLKEM768** key agreement (X25519 + ML-KEM-768,
    NIST FIPS 203). Current Chrome, Edge, Firefox and Safari use it automatically.
  - Cloudflare edge ↔ the Unraid box: the `cloudflared` tunnel is an outbound TLS 1.3 connection that also uses
    X25519MLKEM768. Nothing listens on the internet at home, and no router ports are open.
  - Source: [Cloudflare's post-quantum support by product](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/).
  Keep the `cloudflared` image current: `docker compose pull cloudflared && docker compose up -d cloudflared` now and then.
  You can confirm it in a browser: Chrome DevTools → Security shows the key exchange as `X25519MLKEM768`.
- **Password hashing is not meaningfully weakened by quantum computers.** The best known quantum attack on hashes
  (Grover) at most halves the effective security of a preimage search, and Argon2id's memory hardness makes even
  that impractical. The real risk to passwords is reuse and guessing, which the rules above address.
- **Session tokens and link tokens** are 160–256 random bits checked server-side, again only affected by Grover's
  square-root speed-up, which leaves far more margin than needed.
- **Signatures on TLS certificates** are still classical (Cloudflare lists post-quantum certificates as not yet
  deployed). That only matters for a live man-in-the-middle with a working quantum computer, not for recorded
  traffic, and it will be fixed at Cloudflare's edge without changes here.
- No crypto is hand-rolled: Argon2 comes from `@node-rs/argon2` (native bindings to the RustCrypto `argon2` crate),
  TOTP and sessions from Better Auth, and TLS from Cloudflare.

## What the operator should do

- Keep `.env` private (`chmod 600 .env`) and `BETTER_AUTH_SECRET` long and random; changing it signs everyone out and
  breaks two-factor setups.
- Set `FC_WEB_BIND=127.0.0.1` if you don't need the web port on your LAN. On the LAN, a device could send its own
  `CF-Connecting-IP` header, which only affects rate limiting.
- Back up the database (see deploy.md). Backups contain password hashes and encrypted 2FA secrets; store them on the
  array, not in a public place.
