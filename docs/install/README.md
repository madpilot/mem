# Installing mem

mem runs as one container, with Postgres on a separate host. Something in front of the container
has to terminate TLS: a reverse proxy such as nginx, Caddy or
[nginx-proxy](https://github.com/nginx-proxy/nginx-proxy).

The image is `ghcr.io/madpilot/mem`. CI publishes it from `main`, tagged `latest` and
`sha-<commit>`. Pin a `sha-` tag in production, so a restart never changes the version you run.

Start with the steps on this page, then follow the guide for how you run containers:

- [Docker](docker.md): `docker run`, behind a reverse proxy you already have.
- [Docker Compose](docker-compose.md): a Compose project behind nginx-proxy and acme-companion.

## 1. Create the secrets

On the app host:

1. Copy the [`deploy`](../../deploy) directory to the app host. The rest of these guides run from
   inside it.
2. Run `./generate-secrets.sh`. It creates the role passwords, the cookie and token signing keys
   and the TOTP encryption key in `secrets/`, and never replaces a file that already exists.
3. Copy the CA certificate that signed the Postgres server certificate to
   `secrets/database_ca.crt`.

Keep `secrets/` backed up somewhere safe. Losing `totp_key` makes the stored authenticator secret
unreadable, and losing `jwks.json` or `cookie_keys` signs out every client.

The container runs as a non-root user, so every file in `secrets/` must be readable by everyone
(mode `0644`). The `secrets` directory, mode `0700`, is what keeps other users on the host out.

## 2. Prepare the database host

You need Postgres 18, reachable from the app host, with TLS on.

1. Create the database, then create the two roles and their schemas. `roles.sql` ships in the
   image. Copy the role passwords from the app host's `secrets/` first:

   ```sh
   docker run --rm --entrypoint cat ghcr.io/madpilot/mem:latest db/roles.sql > roles.sql
   psql -v ON_ERROR_STOP=1 -v database=mem \
     -v migrator_password="$(cat secrets/migrator_password)" \
     -v app_password="$(cat secrets/app_password)" \
     -U postgres -d mem -f roles.sql
   ```

   The migration role, `mem_migrator`, owns the schema. The runtime role, `mem_app`, is the one the
   server connects as: it can read and write rows but can't change the schema.

2. Turn on TLS with a certificate whose name matches the host name the app host connects to. By
   default the server connects with `verify-full` and checks the certificate against
   `database_ca.crt`. See [TLS modes](#tls-modes) for the alternatives.
3. In `pg_hba.conf`, accept `mem_migrator` and `mem_app` only from the app host's address, and
   only over TLS (`hostssl`):

   ```
   hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256
   ```

   To have Postgres check a client certificate as well, see [Mutual TLS](#mutual-tls-optional).
4. Back up with nightly, encrypted `pg_dump`s run from the database host.

## TLS modes

`DATABASE_TLS` sets how the server secures its connection to Postgres:

- `verify-full` (default): TLS, with the server certificate checked against `DATABASE_CA_FILE`
  and the host name. Use this whenever the connection crosses a network you don't control.
- `require`: TLS, without checking the server certificate. Traffic is encrypted, but anyone who
  can intercept it can pretend to be the database and collect the password. `DATABASE_CA_FILE` is
  ignored.
- `disable`: no TLS. Only for a private network you trust, such as a Docker network on the same
  host.

## Passwords in the environment

The server reads the role password from `DATABASE_PASSWORD_FILE` by default. If your platform
can't mount files, set `DATABASE_PASSWORD` instead. When both are set, `DATABASE_PASSWORD` wins.

Environment variables show up in `docker inspect` and can end up in crash reports, so prefer the
file where you can.

## Mutual TLS (optional)

By default the server proves who it is with a password. With mutual TLS, it also presents a client
certificate, and Postgres checks it against a CA before it accepts the connection. A stolen
password is then useless without the matching key.

1. On the database host, set `ssl_ca_file` in `postgresql.conf` to the CA that signs the client
   certificates. It can be the same CA as the server certificate, or a separate one.
2. Issue one client certificate for each role, with the role name as its common name:
   `CN=mem_app` and `CN=mem_migrator`. Postgres matches the common name to the role, so one
   certificate can't connect as the other role.

   ```sh
   for role in mem_app mem_migrator; do
     openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=$role" \
       -keyout "$role.key" -out "$role.csr"
     openssl x509 -req -sha256 -days 825 -in "$role.csr" \
       -CA client-ca.crt -CAkey client-ca.key -CAcreateserial -out "$role.crt"
   done
   ```

3. Copy them to the app host's `secrets/` as `app_client.crt`, `app_client.key`,
   `migrator_client.crt` and `migrator_client.key`, mode `0644`.
4. In `pg_hba.conf`, choose what Postgres asks for:

   ```
   # The certificate and the password.
   hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256  clientcert=verify-full

   # The certificate alone.
   hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  cert
   ```

   With `cert`, you can leave `DATABASE_PASSWORD` and `DATABASE_PASSWORD_FILE` unset.

5. Give each container its certificate with `DATABASE_CLIENT_CERT_FILE` and
   `DATABASE_CLIENT_KEY_FILE`. The [Docker](docker.md#mutual-tls) and
   [Docker Compose](docker-compose.md#mutual-tls) guides show how.

Mutual TLS works with `verify-full` and `require`. The server refuses to start with only one of
the two settings, or with `DATABASE_TLS=disable`.

## Silent pushes (optional)

Without APNs credentials the server sends no pushes. The iOS and Watch apps then catch up when they
open, and from background app refresh, which iOS runs when it chooses. With them, the server sends
a silent push after each change, so the apps sync in the background within seconds.

1. In your Apple developer account, create an APNs key (Certificates, Identifiers & Profiles →
   Keys). Download the `.p8` file and note its key ID and your team ID.
2. Copy the `.p8` file to `secrets/apns_key.p8` on the app host, mode `0644`.
3. Set `MEM_APNS_KEY_FILE`, `MEM_APNS_KEY_ID` and `MEM_APNS_TEAM_ID` on the server container. The
   [Docker](docker.md#silent-pushes) and [Docker Compose](docker-compose.md#silent-pushes) guides
   show how. The server logs `MEM_APNS_KEY_FILE is not set` at startup when it has no credentials.

If you build the iOS app under your own bundle ID, set `MEM_APNS_TOPIC` to it, and give the Watch
app that ID with `.watchkitapp` appended.

## Check it works

After you create the owner account and start the server, sign in from the CLI:

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Check mem works today"
mem today
```

## Upgrading

Run the migration before starting the new server. Migrations only add to the schema, so the old
server keeps working while it runs. Each guide has the commands.

## How the container is locked down

- It runs as the image's `node` user, not root. The application files belong to root, so the
  server can't change its own code.
- The root filesystem is read-only. `/tmp` is a `tmpfs`.
- Every Linux capability is dropped, and `no-new-privileges` stops anything gaining more.
- npm isn't in the image.
- Secrets are mounted as files, not passed as environment variables, which `docker inspect` and
  crash reports can show.
- `MEM_TRUST_PROXY` says how many proxies are in front of the server. With 1, the server takes the
  client's address from the last `X-Forwarded-For` entry, the one your proxy added. Lockouts and
  rate limits key on that address, so don't put another proxy in front without raising it.

## Maintenance the server does itself

Every hour, the server deletes:

- tombstones (deleted rows) older than 30 days, and
- expired OAuth tokens, sign-in challenges and web sessions.

A device that hasn't synced since before a purged delete gets `410 Gone` from the change feed,
and resyncs from scratch.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MEM_PUBLIC_URL` | (required) | The public origin. Also the OAuth issuer and the passkey relying party, so changing its host name orphans every passkey. |
| `MEM_HOST`, `MEM_PORT` | `0.0.0.0`, `3000` | Where the server listens inside the container. |
| `MEM_TRUST_PROXY` | `0` | How many proxies are in front of the server. |
| `MEM_COOKIE_KEYS_FILE` | (required) | Cookie signing keys, one a line. The first signs; the rest still verify, so you can rotate. |
| `MEM_JWKS_FILE` | (required) | A JSON Web Key Set of private keys that sign ID tokens. |
| `MEM_TOTP_KEY_FILE` | (required) | 32 random bytes, base64, that encrypt the TOTP secret. |
| `MEM_APNS_KEY_FILE`, `MEM_APNS_KEY_ID`, `MEM_APNS_TEAM_ID` | (none) | The APNs `.p8` key, its ID and your Apple team ID. Set all three or none. See [Silent pushes](#silent-pushes-optional). |
| `MEM_APNS_TOPIC` | `au.id.eftos.myles.mem` | The iOS app's bundle ID. The server pushes to the Watch app as this ID with `.watchkitapp` appended. |
| `DATABASE_HOST` | (required) | The Postgres host. |
| `DATABASE_PORT`, `DATABASE_NAME` | `5432`, `mem` | |
| `DATABASE_USER` | (required) | `mem_app` for the server, `mem_migrator` for migrations. |
| `DATABASE_PASSWORD`, `DATABASE_PASSWORD_FILE` | (one required without a client certificate) | The role's password, or a file holding it. `DATABASE_PASSWORD` wins when both are set. See [Passwords in the environment](#passwords-in-the-environment). |
| `DATABASE_TLS` | `verify-full` | `verify-full`, `require` or `disable`. See [TLS modes](#tls-modes). |
| `DATABASE_CA_FILE` | (required with `verify-full`) | The CA certificate the Postgres certificate must chain to. |
| `DATABASE_CLIENT_CERT_FILE`, `DATABASE_CLIENT_KEY_FILE` | (none) | The role's client certificate and key, for mutual TLS. Set both or neither. See [Mutual TLS](#mutual-tls-optional). |
