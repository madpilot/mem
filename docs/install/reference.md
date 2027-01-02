# Reference

## Settings

Each secret can come from its variable, or from a file its `_FILE` variable names. The variable
wins when both are set. See [Secrets as files](docker-secrets.md).

| Variable | Default | Meaning |
| --- | --- | --- |
| `MEM_PUBLIC_URL` | (required) | The public origin. Also the OAuth issuer and the passkey relying party, so changing its host name orphans every passkey. Must be `https`, unless the host is `localhost`. |
| `MEM_HOST`, `MEM_PORT` | `0.0.0.0`, `3000` | Where the server listens inside the container. |
| `MEM_TRUST_PROXY` | `0` | How many proxies are in front of the server. See [Proxies](#proxies). |
| `MEM_COOKIE_KEYS`, `MEM_COOKIE_KEYS_FILE` | (required) | Cookie signing keys of at least 32 characters, separated by commas or new lines. The first signs; the rest still verify, so you can rotate. |
| `MEM_JWKS`, `MEM_JWKS_FILE` | (required) | A JSON Web Key Set of private keys that sign ID tokens. |
| `MEM_TOTP_KEY`, `MEM_TOTP_KEY_FILE` | (required) | 32 random bytes, base64, that encrypt the TOTP secret. |
| `MEM_APNS_KEY`, `MEM_APNS_KEY_FILE` | (none) | The APNs `.p8` key. Set with `MEM_APNS_KEY_ID` and `MEM_APNS_TEAM_ID`, or not at all. See [Silent pushes](silent-pushes.md). |
| `MEM_APNS_KEY_ID`, `MEM_APNS_TEAM_ID` | (none) | The APNs key's ID and your Apple team ID. |
| `MEM_APNS_TOPIC` | `au.id.eftos.myles.mem` | The iOS app's bundle ID. The server pushes to the Watch app as this ID with `.watchkitapp` appended. |
| `DATABASE_HOST` | (required) | The Postgres host. |
| `DATABASE_PORT`, `DATABASE_NAME` | `5432`, `mem` | |
| `DATABASE_USER` | (required) | `mem_app` for the server, `mem_migrator` for migrations. |
| `DATABASE_PASSWORD`, `DATABASE_PASSWORD_FILE` | (required without a client certificate) | The role's password. |
| `DATABASE_TLS` | `disable` | `disable`, `require` or `verify-full`. See [TLS modes](remote-postgres.md#tls-modes). |
| `DATABASE_CA_FILE` | (required with `verify-full`) | The CA certificate the database's certificate must chain to. |
| `DATABASE_CLIENT_CERT_FILE`, `DATABASE_CLIENT_KEY_FILE` | (none) | The role's client certificate and key. Set both or neither. See [Mutual TLS with Postgres](postgres-mtls.md). |

`verify-full` used to be the default. The server refuses to start when `DATABASE_CA_FILE` or a
client certificate is set but `DATABASE_TLS` isn't, so an install that relied on the old default
can't drop to plain text on upgrade. Set `DATABASE_TLS=verify-full` to fix it.

## Proxies

`MEM_TRUST_PROXY` says how many proxies are in front of the server. With 1, the server takes the
client's address from the last `X-Forwarded-For` entry, the one your proxy added. Lockouts and
rate limits key on that address, so don't put another proxy in front without raising it.

The proxy must pass WebSocket upgrades, which the apps use for live sync. nginx-proxy and Caddy do
this by default.

## How the container is locked down

- It runs as the image's `node` user, not root. The application files belong to root, so the
  server can't change its own code.
- The root filesystem is read-only (`read_only`, `--read-only`). `/tmp` is a `tmpfs`.
- Every Linux capability is dropped (`cap_drop: ALL`, `--cap-drop ALL`), and `no-new-privileges`
  stops anything gaining more.
- npm isn't in the image.

## Maintenance the server does itself

Every hour, the server deletes:

- tombstones (deleted rows) older than 30 days, and
- expired OAuth tokens, sign-in challenges and web sessions.

A device that hasn't synced since before a purged delete gets `410 Gone` from the change feed,
and resyncs from scratch.
