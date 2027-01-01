# Installing mem

mem runs as one container on an app host, with Postgres 18 on a database host. Something in front
of the container terminates TLS: a reverse proxy such as nginx, Caddy or
[nginx-proxy](https://github.com/nginx-proxy/nginx-proxy).

This page sets up the secrets and the database, and checks that the app host can reach the
database. Then follow the guide for how you run containers:

- [Docker](docker.md): `docker run`, behind a reverse proxy you already have.
- [Docker Compose](docker-compose.md): a Compose project behind nginx-proxy and acme-companion.

The examples use these names. Replace them with your own:

| Example | Meaning |
| --- | --- |
| `mem.example.com` | The public host name of mem. |
| `db.example.com` | The database host's name, as the app host reaches it. |
| `203.0.113.10` | The app host's address, as the database host sees it. |
| `sha-abc1234` | The image tag to run. CI publishes `ghcr.io/madpilot/mem` from `main`, tagged `latest` and `sha-<commit>`. Pin a `sha-` tag, so a restart never changes the version you run. |
| `/srv/mem` | The directory on the app host that holds the secrets and, for Compose, `compose.yaml`. |

## 1. Create the secrets

On the app host, create the secrets directory. The container runs as a non-root user, so each file
must be readable by everyone. The directory's mode, `0700`, is what keeps other users out:

```sh
sudo mkdir -p /srv/mem/secrets
sudo chown "$USER" /srv/mem /srv/mem/secrets
chmod 700 /srv/mem/secrets
cd /srv/mem
umask 022
```

Then create the role passwords and the server's keys:

```sh
# The database role passwords.
openssl rand -hex 24 > secrets/migrator_password
openssl rand -hex 24 > secrets/app_password

# Cookie signing keys, one a line. The first signs; the rest still verify, so you can rotate.
openssl rand -hex 32 > secrets/cookie_keys

# Encrypts the owner's TOTP secret.
openssl rand -base64 32 > secrets/totp_key

# The key that signs ID tokens, as a JSON Web Key Set. Generated with the image's Node.
docker run --rm --entrypoint node ghcr.io/madpilot/mem:sha-abc1234 --input-type=module -e "
  import { generateKeyPairSync, randomUUID } from 'node:crypto';
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = { ...privateKey.export({ format: 'jwk' }), kid: randomUUID(), use: 'sig', alg: 'RS256' };
  console.log(JSON.stringify({ keys: [key] }));
" > secrets/jwks.json
```

Check every file is there, readable by everyone, and not empty:

```sh
ls -l secrets
```

```
-rw-r--r-- 1 you you   49 ... app_password
-rw-r--r-- 1 you you   65 ... cookie_keys
-rw-r--r-- 1 you you 1700 ... jwks.json
-rw-r--r-- 1 you you   49 ... migrator_password
-rw-r--r-- 1 you you   45 ... totp_key
```

Back up `secrets/` somewhere safe. Losing `totp_key` makes the stored authenticator secret
unreadable, and losing `jwks.json` or `cookie_keys` signs out every client.

## 2. Prepare the database host

### Give Postgres a certificate

The server checks the database's certificate against a CA and the host name (`verify-full`). If
you don't already have a certificate for `db.example.com`, make a private CA and sign one. In bash,
on a machine you trust:

```sh
# The CA. Keep ca.key offline once you've signed what you need.
openssl req -x509 -newkey rsa:4096 -sha256 -days 3650 -nodes \
  -keyout ca.key -out ca.crt -subj "/CN=mem database CA"

# The database's certificate. The name must match the host name the app host connects to.
openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout server.key -out server.csr -subj "/CN=db.example.com"
openssl x509 -req -sha256 -days 825 -in server.csr \
  -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt \
  -extfile <(printf 'subjectAltName=DNS:db.example.com\n')
```

Copy `ca.crt` to the app host as `/srv/mem/secrets/database_ca.crt`, mode `0644`.

On the database host, install the certificate and key where Postgres can read them. Postgres
refuses a key that other users can read:

```sh
sudo install -d -o postgres -g postgres -m 700 /etc/postgresql/ssl
sudo install -o postgres -g postgres -m 644 server.crt /etc/postgresql/ssl/
sudo install -o postgres -g postgres -m 600 server.key /etc/postgresql/ssl/
```

### Turn on TLS

In `postgresql.conf`, listen on the network and turn on TLS. Its location depends on your
distribution; `sudo -u postgres psql -c 'SHOW config_file;'` prints it.

```
listen_addresses = '*'
ssl = on
ssl_cert_file = '/etc/postgresql/ssl/server.crt'
ssl_key_file = '/etc/postgresql/ssl/server.key'
```

### Create the database and roles

mem uses two roles. `mem_migrator` owns the schema and runs the migrations. `mem_app` is the role
the server runs as: it reads and writes rows, but can't change the schema.

Start `psql` as the superuser:

```sh
sudo -u postgres psql
```

Then run:

```sql
CREATE DATABASE mem;
\connect mem

CREATE ROLE mem_migrator LOGIN;
CREATE ROLE mem_app LOGIN;

GRANT CONNECT ON DATABASE mem TO mem_migrator, mem_app;

CREATE SCHEMA mem AUTHORIZATION mem_migrator;
CREATE SCHEMA mem_meta AUTHORIZATION mem_migrator;

GRANT USAGE ON SCHEMA mem TO mem_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mem_migrator IN SCHEMA mem
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mem_app;
ALTER DEFAULT PRIVILEGES FOR ROLE mem_migrator IN SCHEMA mem
  GRANT USAGE, SELECT ON SEQUENCES TO mem_app;

ALTER ROLE mem_migrator SET search_path = mem;
ALTER ROLE mem_app SET search_path = mem;
```

Set each role's password. `\password` prompts for it and sends it hashed, so it stays out of your
shell and `psql` history. Paste the contents of `secrets/migrator_password`, then
`secrets/app_password`, from the app host:

```sql
\password mem_migrator
\password mem_app
```

### Accept connections from the app host

In `pg_hba.conf` (`SHOW hba_file;` prints its location), accept the two roles only from the app
host, and only over TLS:

```
hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256
```

Restart Postgres, since `listen_addresses` changed:

```sh
sudo systemctl restart postgresql
```

Check TLS is on:

```sh
sudo -u postgres psql -c 'SHOW ssl;'
```

```
 ssl
-----
 on
```

Back up with nightly, encrypted `pg_dump`s run from the database host.

## 3. Check the app host can reach the database

Run these from `/srv/mem` on the app host.

Check the database's certificate chains to your CA and matches its host name:

```sh
openssl s_client -starttls postgres -connect db.example.com:5432 \
  -CAfile secrets/database_ca.crt -verify_hostname db.example.com -brief </dev/null
```

The output includes `Verification: OK`. Anything else means the server will refuse to connect:
check the certificate's name and the CA.

Then connect as each role, with the same checks the server makes. This uses `psql` from the
Postgres image, so you don't need it on the app host:

```sh
for role in mem_migrator mem_app; do
  PGPASSWORD="$(cat "secrets/${role#mem_}_password")" docker run --rm --user 65534:65534 \
    -e PGPASSWORD -v "$PWD/secrets/database_ca.crt:/certs/ca.crt:ro" \
    postgres:18-alpine psql \
    "host=db.example.com dbname=mem user=$role sslmode=verify-full sslrootcert=/certs/ca.crt" \
    -c 'SELECT current_user, ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid();'
done
```

Each role prints a row with `ssl` set to `t`:

```
 current_user | ssl | version
--------------+-----+---------
 mem_migrator | t   | TLSv1.3
(1 row)

 current_user | ssl | version
--------------+-----+---------
 mem_app      | t   | TLSv1.3
(1 row)
```

If a connection fails:

- `no pg_hba.conf entry`: the `pg_hba.conf` line doesn't match the app host's address, the role
  or the database, or the connection isn't using TLS.
- `password authentication failed`: the password set with `\password` doesn't match the file.
- `server certificate ... does not match host name`: the certificate's name isn't
  `db.example.com`.

Now run mem with [Docker](docker.md) or [Docker Compose](docker-compose.md).

## TLS modes

`DATABASE_TLS` sets how the server secures its connection to Postgres:

- `verify-full` (default): TLS, with the server certificate checked against `DATABASE_CA_FILE`
  and the host name. Use this whenever the connection crosses a network you don't control.
- `require`: TLS, without checking the server certificate. Traffic is encrypted, but anyone who
  can intercept it can pretend to be the database and collect the password. `DATABASE_CA_FILE` is
  ignored.
- `disable`: no TLS, to a local or remote host. Passwords and data cross the network in plain
  text, so use it only on a network you trust, such as a private network or a VPN between the
  hosts. `DATABASE_CA_FILE` is ignored. On the database host, use `host` rather than `hostssl` in
  `pg_hba.conf`; you can skip [Give Postgres a certificate](#give-postgres-a-certificate) and
  [Turn on TLS](#turn-on-tls), apart from `listen_addresses`.

To test a connection in one of the other modes, use `sslmode=require` or `sslmode=disable` in the
`psql` commands, and leave out `sslrootcert` and the CA mount.

## Passwords in the environment

The server reads the role password from the file `DATABASE_PASSWORD_FILE` names. If your platform
can't mount files, set `DATABASE_PASSWORD` instead. When both are set, `DATABASE_PASSWORD` wins.

Environment variables show up in `docker inspect` and can end up in crash reports, so prefer the
file where you can.

## Mutual TLS (optional)

By default the server proves who it is with a password. With mutual TLS, it also presents a client
certificate, and Postgres checks it against a CA before it accepts the connection. A stolen
password is then useless without the matching key.

1. Issue one client certificate for each role, with the role name as its common name. Postgres
   matches the common name to the role, so one role's certificate can't connect as the other.
   This uses the CA from [Give Postgres a certificate](#give-postgres-a-certificate); a separate
   CA works too.

   ```sh
   for role in mem_migrator mem_app; do
     openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=$role" \
       -keyout "$role.key" -out "$role.csr"
     openssl x509 -req -sha256 -days 825 -in "$role.csr" \
       -CA ca.crt -CAkey ca.key -CAcreateserial -out "$role.crt"
   done
   ```

2. Copy them to the app host's `secrets/`, mode `0644`, as `migrator_client.crt`,
   `migrator_client.key`, `app_client.crt` and `app_client.key`.
3. On the database host, install the CA that signed them, and tell Postgres to check client
   certificates against it:

   ```sh
   sudo install -o postgres -g postgres -m 644 ca.crt /etc/postgresql/ssl/
   ```

   In `postgresql.conf`:

   ```
   ssl_ca_file = '/etc/postgresql/ssl/ca.crt'
   ```

4. In `pg_hba.conf`, replace the line from earlier with one of these:

   ```
   # The certificate and the password.
   hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256  clientcert=verify-full

   # The certificate alone.
   hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  cert
   ```

   With `cert`, the server needs no password: leave `DATABASE_PASSWORD` and
   `DATABASE_PASSWORD_FILE` unset.

5. Reload Postgres:

   ```sh
   sudo -u postgres psql -c 'SELECT pg_reload_conf();'
   ```

6. From the app host, check each role connects with its certificate. `libpq` refuses a key file
   that other users can read, so the command copies the key to mode `0600` inside the container
   first:

   ```sh
   for role in mem_migrator mem_app; do
     name="${role#mem_}"
     PGPASSWORD="$(cat "secrets/${name}_password")" docker run --rm --user 65534:65534 \
       -e PGPASSWORD -e ROLE="$role" \
       -v "$PWD/secrets/database_ca.crt:/certs/ca.crt:ro" \
       -v "$PWD/secrets/${name}_client.crt:/certs/client.crt:ro" \
       -v "$PWD/secrets/${name}_client.key:/certs/client.key:ro" \
       postgres:18-alpine sh -c '
         install -m 600 /certs/client.key /tmp/client.key &&
         psql "host=db.example.com dbname=mem user=$ROLE sslmode=verify-full sslrootcert=/certs/ca.crt sslcert=/certs/client.crt sslkey=/tmp/client.key" \
           -c "SELECT current_user, client_dn FROM pg_stat_ssl WHERE pid = pg_backend_pid();"'
   done
   ```

   ```
    current_user |    client_dn
   --------------+------------------
    mem_migrator | /CN=mem_migrator
   (1 row)

    current_user |  client_dn
   --------------+-------------
    mem_app      | /CN=mem_app
   (1 row)
   ```

   Run the command from [step 3](#3-check-the-app-host-can-reach-the-database) again, which sends
   no certificate. Postgres now refuses it with `connection requires a valid client certificate`.

7. Give each container its certificate with `DATABASE_CLIENT_CERT_FILE` and
   `DATABASE_CLIENT_KEY_FILE`. The [Docker](docker.md#mutual-tls) and
   [Docker Compose](docker-compose.md#mutual-tls) guides show how.

Mutual TLS works with `verify-full` and `require`. The server refuses to start with only one of the
two settings, or with `DATABASE_TLS=disable`.

## Silent pushes (optional)

Without APNs credentials the server sends no pushes. The iOS and Watch apps then catch up when they
open, and from background app refresh, which iOS runs when it chooses. With them, the server sends
a silent push after each change, so the apps sync in the background within seconds.

1. In your Apple developer account, create an APNs key (Certificates, Identifiers & Profiles →
   Keys). Download the `.p8` file and note its key ID and your team ID.
2. Copy the `.p8` file to `secrets/apns_key.p8` on the app host, mode `0644`.
3. Set `MEM_APNS_KEY_FILE`, `MEM_APNS_KEY_ID` and `MEM_APNS_TEAM_ID` on the server container. The
   [Docker](docker.md#silent-pushes) and [Docker Compose](docker-compose.md#silent-pushes) guides
   show how.

When it starts without credentials, the server logs `MEM_APNS_KEY_FILE is not set`. If you build
the iOS app under your own bundle ID, set `MEM_APNS_TOPIC` to it, and give the Watch app that ID
with `.watchkitapp` appended.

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
