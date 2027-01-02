# Security

The server is exposed to the public internet. It stores one person's tasks, which can include
personal information, and it accepts writes from AI assistants through MCP.

## Threat model

| Threat | Main defences |
| --- | --- |
| Credential stuffing and brute force | Passkey-first login, rate limits, lockout |
| Stolen refresh token | Rotation with reuse detection, idle expiry, per-grant revocation |
| XSS stealing tokens from the web app | BFF: no tokens in the browser, strict CSP |
| CSRF | `SameSite=Strict` cookies, plus an origin check on state-changing requests |
| Cross-site WebSocket hijacking | `Origin` check on cookie-authenticated upgrades |
| Prompt injection through task text, via MCP | Read-only MCP by default, no delete tool, explicit write consent |
| Database traffic intercepted between hosts | TLS with `verify-full` and a pinned CA, when the database is on another host |
| Container compromise | Non-root, read-only filesystem, runtime database role without DDL |
| Malicious or compromised dependency | Pinned lockfile, Renovate, `npm audit` in CI |

## Authorization server

The server includes an OAuth 2.1 authorization server built on `oidc-provider`. It isn't hand-rolled.

Rejected: an external IdP such as Authentik, Keycloak or Pocket ID. It's another service to run,
patch and integrate, for one user, and the server would still need to serve the MCP discovery
metadata itself.

### Login

- There's one account. Sign-up is disabled.
- The owner is created by a bootstrap command run inside the container. The command prints
  recovery codes once.
- The primary login is a passkey (WebAuthn). Passkeys are discoverable credentials with user
  verification required, so sign-in asks for no username and the passkey counts as both factors.
  The relying party ID is the hostname of `MEM_PUBLIC_URL`. Changing that hostname orphans every
  passkey, and sign-in falls back to the recovery login.
- After a recovery login, while the account has no passkey, the server offers to add one. The offer
  can be declined each time.
- That offer is the weak point: anyone who completes one recovery login, by phishing the password
  and a TOTP code in real time or by finding a recovery code, can add their own passkey and keep
  access. Attestation is `none`, so any authenticator is accepted. Three things make that visible
  and reversible:
  - The sign-in and consent pages name each passkey added in the last 14 days, with the date it
    was added. These pages are shown before sign-in, so anyone who loads them sees the name and
    date too. The name is one the person who added it chose, so this reveals little.
  - `passkey.registered` records the authenticator's AAGUID, whether the passkey can sync and
    whether it's backed up, so an unfamiliar authenticator stands out in the audit log. Failed
    registrations are recorded as `passkey.registration_failed`.
  - The `passkeys` server command lists passkeys and removes one, recorded as `passkey.removed`.
    It runs in the container, so removing a passkey needs access to the host rather than a
    sign-in.
- Changing the password or TOTP secret doesn't remove passkeys. There's no command to change
  either yet; when there is, it should decide whether to.
- Each WebAuthn challenge is stored against the sign-in's `oidc-provider` interaction, lasts five
  minutes and is deleted when it's answered, so an assertion can't be replayed. Only the browser
  holding the interaction cookie can answer it.
- The recovery login is a password (argon2id) plus a TOTP code. A recovery code can replace the TOTP
  code once.
- Each successful login, failed login (including a passkey sign-in whose challenge has expired),
  new grant and revocation is written to `audit_events`.

### Flows

Every client is a public client using the authorization code flow with PKCE (S256). The CLI is the
exception: it uses the device authorization grant.

| Client | Flow | Token storage |
| --- | --- | --- |
| iOS | `ASWebAuthenticationSession` | App Group keychain |
| Watch | The phone signs in as `mem-watchos` and hands the tokens over through WatchConnectivity | Watch keychain |
| Mac | `ASWebAuthenticationSession` | App Group keychain |
| CLI | Device authorization grant | OS keychain, or a `0600` file |
| Web | BFF: the server runs the flow | Encrypted in `web_sessions` |
| MCP clients | Dynamic client registration, then authorization code with PKCE | Held by the MCP client |

Dynamic client registration is open, because MCP clients can't be registered ahead of time. So
anyone can register a client, and the rules below limit what one can do:

- A registered client must be public (`token_endpoint_auth_method: none`), use only the
  `authorization_code` and `refresh_token` grants, and redirect to `https` or to `http` on a
  loopback address.
- It can't take the name of one of mem's own clients, compared without case or extra spaces.
- Its consent page labels it an unverified app and names the host it redirects to.
- It needs a sign-in within the same authorization, even when the browser already has a session.
  Otherwise one click on a link someone was sent would grant it access.
- It expires 24 hours after registration unless it's granted access. Its first grant keeps it.

### Tokens

- Access tokens last 15 minutes and are bound to the API audience (`<origin>/v1`). They're opaque,
  not JWTs, so revoking a grant takes effect on the next request.
- MCP clients ask for the `<origin>/mcp` audience instead. `/v1` refuses those tokens, except on
  requests the MCP endpoint relays in-process, which carry a secret made at startup. Relaying the
  token keeps one set of API rules without letting an MCP token be used against the whole API, or
  issuing the endpoint a token of its own.
- Refresh tokens rotate on every use. Reusing a spent refresh token revokes the whole grant.
  `oidc-provider` does this itself when `rotateRefreshToken` is on, and
  `packages/server/test/auth.test.ts` checks it.
- `oidc-provider` reads a refresh token or authorization code and marks it used in two separate
  adapter calls, not one atomic step. Two requests sent at the same moment with the same token can
  both succeed. The window is milliseconds and needs the token itself, so it's accepted. Making
  `find` claim the row would break the reuse detection above, which relies on reading a spent
  token.
- A refresh token expires after 90 days without use. Each rotation issues a fresh token, so active
  clients stay signed in.
- A grant lasts a year, so after a year each client signs in again, however active it is.
- Clients don't need to request `offline_access`: every client allowed the refresh grant gets a
  refresh token.
- Every login needs both factors. A TOTP code is accepted once: a code replayed within its window
  is refused.
- First-party clients are registered statically in `packages/server/src/auth/provider.ts`. The iOS
  app (`mem-ios`), the Mac app (`mem-macos`) and the Watch (`mem-watchos`, signed in by the phone)
  redirect to the private-use scheme `au.id.eftos.myles.mem:/oauth/callback`. Universal
  links would need an associated domain compiled into the app, which a self-hosted server can't
  provide.
- The account settings page lists active grants per client and can revoke them.
  - A grant's "last used" is when it was last issued a token. Clients refresh at least every 15
    minutes while in use, so that's as precise as it needs to be, without a write on every request.
  - Revoking a grant deletes its tokens and its push devices, and records `grant.revoked`. Its
    sockets close at their next ping.
  - The audit log also shows failed sign-ins that never reached an account. There's one account, so
    they were all attempts on it.

### Scopes

| Scope | Allows | Granted to |
| --- | --- | --- |
| `tasks:read` | Reading tasks, categories, alarms, places and the change feed | All clients |
| `tasks:write` | Creating, updating, completing and deleting tasks, alarms and places | Native apps, CLI, web, and MCP when requested |
| `categories:write` | Creating, renaming, moving and deleting categories | Native apps, CLI and web |
| `account:admin` | Managing grants, and reading passkeys and the audit log | Web BFF session only |

## Web app

- The BFF holds the access and refresh tokens, encrypted, in `web_sessions`. The browser never sees
  them.
- The session cookie is HttpOnly, `Secure` and `SameSite=Strict`, with the `__Host-` prefix.
- The content security policy is strict: `default-src 'self'`, no inline scripts, no `eval`, and
  `frame-ancestors 'none'`.
- Other headers: HSTS (without `preload`, which is the operator's choice), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: same-origin`, and a restrictive `Permissions-Policy`.
- CORS is closed. The web app is same-origin, and native clients don't need CORS.

## API

- Every request body is validated against the OpenAPI schema, and unknown fields are rejected.
- Auth endpoints are rate limited per client network and per account, with exponential backoff and
  a temporary lockout after repeated failures:
  - A client network is an IPv4 address, or an IPv6 /64, because anyone given a /64 can use every
    address in it. An IPv4-mapped IPv6 address counts as its IPv4 address.
  - Each client network may make 60 requests a minute to `/oauth/*` and `/interaction/*`. The path
    is decoded before it's matched, as the router does. The count is kept in memory, for at most
    10,000 networks at once.
  - After 5 failed sign-ins in a row, sign-in locks for a minute. Each further failure doubles the
    lockout, up to an hour. A successful sign-in resets the count, and failures older than a day are
    forgotten.
  - Failures are counted from `audit_events`, through an index on the client network, so a
    restart doesn't reset a lockout. An attempt made while locked isn't checked or counted, so it
    can't extend the lockout.
  - Sign-in attempts run one at a time: check the lockout, verify, record. Otherwise a burst sent
    at the same moment would all pass the check before the first failure was recorded.
  - Every failure counts against the client network. Only a wrong TOTP or recovery code after the
    right password counts against the account, so a stranger guessing passwords can't lock the
    owner out. Which factor failed is recorded in the audit log but never shown. Passkey sign-in
    is never locked for the account.
  - Behind a reverse proxy, set `MEM_TRUST_PROXY` to the number of proxies in front of the server:
    1 behind `nginx-proxy`. The server then takes the client address that many hops from the right
    of `X-Forwarded-For`. Entries further left are the client's own, and it can forge them. Left
    at 0 behind a proxy, every request shares the proxy's address, and one attacker locks everyone
    out.
- Other endpoints have a per-grant rate limit of 300 requests a minute. Past it, they answer `429`
  with `Retry-After`.
- Requests to `/v1` with a missing or invalid token are limited to 30 a minute per client
  network. The grant limit can't count them, and each still costs a token lookup. Past the limit,
  that network's requests answer `429` before any lookup, even with a valid token.
- API access tokens are opaque. Each request looks the token up, checks it was issued for the
  `/v1` resource, and checks its grant still exists, so revoking a grant takes effect at once.
- Error responses don't reveal whether an account, client or ID exists.

## WebSocket stream

- Native clients authenticate the upgrade with the same `Authorization: Bearer` header as other
  requests. Tokens are never put in the URL, where proxies and logs would record them.
- The web app authenticates with its session cookie. Browsers send cookies on cross-site WebSocket
  upgrades, and `SameSite` doesn't stop every case, so the server also rejects any cookie-based
  upgrade whose `Origin` isn't the app's own origin. This blocks cross-site WebSocket hijacking.
- A socket lives no longer than the access token or session that opened it. Revoking a grant or
  session closes its sockets.
- Messages carry only a `seq` number, never task data. A socket that's hijacked or logged leaks
  nothing beyond the fact that something changed.
- The server ignores messages that clients send, apart from pong frames, and limits frame size.
- At most 10 sockets per grant.

## Database

Postgres runs in a container next to the server, or on a separate host.

- The host is configurable.
- TLS is off by default, for a database on a private Docker network. For a database on another
  host, the operator sets `verify-full`, which checks the certificate against a pinned CA, or
  `require`. A client certificate adds mutual TLS.
- `verify-full` used to be the default. The server refuses to start with a CA or client
  certificate set but no TLS mode, so a deployment that relied on the old default can't drop to
  plain text on upgrade unnoticed.
- The password comes from `DATABASE_PASSWORD` or, as a Docker secret, `DATABASE_PASSWORD_FILE`.
- There are two roles:
  - **Migration role**: owns the schema and can run DDL. Used only by the one-shot `migrate`
    one-off migration run.
  - **Runtime role**: DML on the application schema only, with no DDL and no superuser. It can't
    read the migration history, and can only append to the audit log.
- `packages/server/db/roles.sql` creates both roles and their schemas. Run it once, as a superuser,
  when setting up a new database.
- On a separate database host, `pg_hba.conf` accepts only the app host's IP.
- Backups are nightly, encrypted `pg_dump`s, run from the database host, not the app container.

## Deployment

- Docker image behind a reverse proxy, such as nginx-proxy or Caddy, which terminates TLS.
- The server trusts as many `X-Forwarded-For` hops as `MEM_TRUST_PROXY` says, and no more.
- The container runs as a non-root user with a read-only root filesystem. Writable scratch space is
  a `tmpfs`.
- Each secret, such as the database password, the cookie and token signing keys, the TOTP
  encryption key and the APNs key, comes from an environment variable or from a Docker secret. The
  secrets are safer, because environment variables show in `docker inspect`.
- The image is built from a base pinned by digest, with a runtime stage that has no npm. Every
  Linux capability is dropped and `no-new-privileges` is set. [Installing mem](../install/README.md)
  walks through it.

## Supply chain

- The pnpm lockfile is committed and CI installs with `--frozen-lockfile`.
- Renovate opens dependency update PRs.
- `npm audit` (through `pnpm audit`) runs in CI and fails on high or critical advisories.
- The Swift package pins exact dependency versions.
