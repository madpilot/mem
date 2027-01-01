# Deploying mem

mem runs as one container behind [nginx-proxy](https://github.com/nginx-proxy/nginx-proxy), which
terminates TLS, with Postgres on a separate host. This guide assumes the app host already runs
nginx-proxy and acme-companion on a Docker network called `proxy`.

The image is `ghcr.io/madpilot/mem`. CI publishes it from `main`, tagged `latest` and
`sha-<commit>`. Pin a `sha-` tag in production, so a restart never changes the version you run.

## 1. Prepare the database host

You need Postgres 18, reachable from the app host, with TLS on.

1. Create the database, then create the two roles and their schemas. `roles.sql` ships in the
   image:

   ```sh
   docker run --rm --entrypoint cat ghcr.io/madpilot/mem:latest db/roles.sql > roles.sql
   psql -v ON_ERROR_STOP=1 -v database=mem \
     -v migrator_password="$(cat secrets/migrator_password)" \
     -v app_password="$(cat secrets/app_password)" \
     -U postgres -d mem -f roles.sql
   ```

   Generate the passwords first, as in step 2. The migration role owns the schema; the runtime role
   the server connects as can read and write rows but can't change the schema.

2. Turn on TLS with a certificate whose name matches the host name the app host connects to. The
   server connects with `verify-full` and checks the certificate against a CA you give it.
3. In `pg_hba.conf`, accept the `mem_migrator` and `mem_app` roles only from the app host's
   address, only over TLS (`hostssl`), and with `scram-sha-256`.
4. Back up with nightly, encrypted `pg_dump`s run from the database host.

## 2. Prepare the app host

1. Copy the [`deploy`](../deploy) directory to the app host.
2. Run `./generate-secrets.sh`. It creates the role passwords, the cookie and token signing keys
   and the TOTP encryption key in `secrets/`, and never replaces a file that already exists.
3. Copy the CA certificate that signed the Postgres certificate to `secrets/database_ca.crt`.
4. Copy `.env.example` to `.env`, and set `MEM_HOST`, `DATABASE_HOST` and `MEM_VERSION`.

Keep `secrets/` backed up somewhere safe. Losing `totp_key` makes the stored authenticator secret
unreadable, and losing `jwks.json` or `cookie_keys` signs out every client.

## 3. First start

```sh
docker compose run --rm migrate
docker compose run --rm -it server node dist/bin/bootstrap-owner.js
docker compose up -d
```

`bootstrap-owner` asks for your name and password, prints an `otpauth://` link and the secret for
your authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes somewhere other than your phone.

Then sign in from the CLI to check everything works:

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Check mem works today"
mem today
```

## Silent pushes (optional)

Without APNs credentials the server sends no pushes. The iOS and Watch apps then catch up when they
open, and from background app refresh, which iOS runs when it chooses. With them, the server sends
a silent push after each change, so the apps sync in the background within seconds.

1. In your Apple developer account, create an APNs key (Certificates, Identifiers & Profiles →
   Keys). Download the `.p8` file and note its key ID and your team ID.
2. Copy the `.p8` file to `secrets/apns_key.p8` on the app host, with the same permissions as the
   other secrets.
3. Add a `compose.override.yaml` next to `compose.yaml`:

   ```yaml
   services:
     server:
       environment:
         MEM_APNS_KEY_FILE: /run/secrets/apns_key
         MEM_APNS_KEY_ID: ABC123DEFG
         MEM_APNS_TEAM_ID: TEAM123456
       secrets:
         - apns_key
   secrets:
     apns_key:
       file: ./secrets/apns_key.p8
   ```

4. Run `docker compose up -d`. The server logs `MEM_APNS_KEY_FILE is not set` at startup when it
   has no credentials.

If you build the iOS app under your own bundle ID, set `MEM_APNS_TOPIC` to it, and give the Watch
app that ID with `.watchkitapp` appended.

## Upgrading

```sh
# Set MEM_VERSION in .env to the new sha- tag, then:
docker compose pull
docker compose run --rm migrate
docker compose up -d
```

Run the migration before starting the new server. Migrations only add to the schema, so the old
server keeps working while it runs.

## How the container is locked down

- It runs as the image's `node` user, not root. The application files belong to root, so the
  server can't change its own code.
- The root filesystem is read-only. `/tmp` is a `tmpfs`.
- Every Linux capability is dropped, and `no-new-privileges` stops anything gaining more.
- npm isn't in the image.
- Secrets come from Docker secrets, mounted as files, not from environment variables, which `docker
  inspect` and crash reports can show. Compose mounts each file with its host mode, and the server
  isn't root, so the files are readable by everyone. The `secrets` directory, mode `0700`, is what
  keeps other users on the host out.
- `MEM_TRUST_PROXY` is 1: the server takes the client's address from the last
  `X-Forwarded-For` entry, the one nginx-proxy added. Don't put another proxy in front without
  raising it. Lockouts and rate limits key on that address.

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
| `DATABASE_USER`, `DATABASE_PASSWORD_FILE` | (required) | `mem_app` for the server, `mem_migrator` for migrations. |
| `DATABASE_TLS` | `verify-full` | `disable` is accepted only for a database on the same host. |
| `DATABASE_CA_FILE` | (required with `verify-full`) | The CA certificate the Postgres certificate must chain to. |
