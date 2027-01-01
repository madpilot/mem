# Installing with Docker Compose

This guide runs mem as a Compose project behind
[nginx-proxy](https://github.com/nginx-proxy/nginx-proxy), which terminates TLS, and
[acme-companion](https://github.com/nginx-proxy/acme-companion), which gets its certificate from
Let's Encrypt. It assumes the app host already runs both on a Docker network called `proxy`. To
use a different proxy, see [Without nginx-proxy](#without-nginx-proxy).

Finish [Installing mem](README.md) first: you need `/srv/mem/secrets`, and a database the app host
can reach as both roles.

Run every command from `/srv/mem`.

## 1. Write `compose.yaml`

Save this as `/srv/mem/compose.yaml`, with your host names and image tag:

```yaml
name: mem

# Shared by the server and the migration: the image, and the container lockdown.
x-mem: &mem
  image: ghcr.io/madpilot/mem:sha-abc1234
  read_only: true
  tmpfs:
    - /tmp
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true

x-database: &database
  DATABASE_HOST: db.example.com
  DATABASE_PORT: 5432
  DATABASE_NAME: mem
  DATABASE_TLS: verify-full
  DATABASE_CA_FILE: /run/secrets/database_ca

services:
  server:
    <<: *mem
    restart: unless-stopped
    environment:
      <<: *database
      DATABASE_USER: mem_app
      DATABASE_PASSWORD_FILE: /run/secrets/app_password
      MEM_PUBLIC_URL: https://mem.example.com
      # nginx-proxy is the one proxy in front of the server.
      MEM_TRUST_PROXY: 1
      MEM_COOKIE_KEYS_FILE: /run/secrets/cookie_keys
      MEM_JWKS_FILE: /run/secrets/jwks
      MEM_TOTP_KEY_FILE: /run/secrets/totp_key
      # Read by nginx-proxy and acme-companion.
      VIRTUAL_HOST: mem.example.com
      VIRTUAL_PORT: 3000
      LETSENCRYPT_HOST: mem.example.com
    secrets:
      - database_ca
      - app_password
      - cookie_keys
      - jwks
      - totp_key
    networks:
      - proxy

  # Runs only when asked: docker compose run --rm migrate
  migrate:
    <<: *mem
    profiles: [tools]
    command: [node, dist/bin/migrate.js]
    environment:
      <<: *database
      DATABASE_USER: mem_migrator
      DATABASE_PASSWORD_FILE: /run/secrets/migrator_password
    secrets:
      - database_ca
      - migrator_password

secrets:
  database_ca:
    file: ./secrets/database_ca.crt
  app_password:
    file: ./secrets/app_password
  migrator_password:
    file: ./secrets/migrator_password
  cookie_keys:
    file: ./secrets/cookie_keys
  jwks:
    file: ./secrets/jwks.json
  totp_key:
    file: ./secrets/totp_key

networks:
  proxy:
    external: true
```

Compose mounts each secret at `/run/secrets/<name>`, with the file's own mode, so the files must
stay readable by everyone, as in [Create the secrets](README.md#1-create-the-secrets).

Check Compose can read the file and finds every secret:

```sh
docker compose config --quiet && echo OK
```

It prints `OK`, or names the problem, such as a missing secret file.

## 2. Create the schema

Run the migrations as `mem_migrator`:

```sh
docker compose run --rm migrate
```

Check `mem_app` can see the tables, but can't change the schema:

```sh
psql_app() {
  PGPASSWORD="$(cat secrets/app_password)" docker run --rm --user 65534:65534 \
    -e PGPASSWORD -v "$PWD/secrets/database_ca.crt:/certs/ca.crt:ro" \
    postgres:18-alpine psql \
    "host=db.example.com dbname=mem user=mem_app sslmode=verify-full sslrootcert=/certs/ca.crt" \
    "$@"
}
psql_app -c '\dt'
psql_app -c 'CREATE TABLE should_fail (id int);'
```

The first command lists the tables in the `mem` schema, owned by `mem_migrator`. The second fails
with `permission denied for schema mem`.

## 3. Create the owner

```sh
docker compose run --rm -it server node dist/bin/bootstrap-owner.js
```

`bootstrap-owner` asks for your name and password, prints an `otpauth://` link and the secret for
your authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 4. Start the server

```sh
docker compose up -d
```

## 5. Check it works

Check the server is healthy. The status shows `(healthy)` about 10 seconds after it starts:

```sh
docker compose ps
```

```
NAME           IMAGE                              ...   STATUS
mem-server-1   ghcr.io/madpilot/mem:sha-abc1234   ...   Up 2 minutes (healthy)
```

If it shows `(unhealthy)` or keeps restarting, read the logs. The server names the setting it
can't use, or the database error:

```sh
docker compose logs server
```

Check the server answers inside its container, then through nginx-proxy:

```sh
docker compose exec server node -e \
  "fetch('http://127.0.0.1:3000/healthz').then(async (r) => console.log(await r.text()))"
curl -fsS https://mem.example.com/healthz
```

Both print `{"status":"ok"}`. If only the second fails, check the nginx-proxy and acme-companion
logs: the certificate can take a minute to arrive the first time.

Finally, sign in from the CLI, and add and list a task:

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Check mem works today"
mem today
```

## Mutual TLS

After you [issue the client certificates](README.md#mutual-tls-optional), give each service its
own. In `compose.yaml`, add to `server`:

```yaml
    environment:
      DATABASE_CLIENT_CERT_FILE: /run/secrets/app_client_cert
      DATABASE_CLIENT_KEY_FILE: /run/secrets/app_client_key
    secrets:
      - app_client_cert
      - app_client_key
```

Add to `migrate`:

```yaml
    environment:
      DATABASE_CLIENT_CERT_FILE: /run/secrets/migrator_client_cert
      DATABASE_CLIENT_KEY_FILE: /run/secrets/migrator_client_key
    secrets:
      - migrator_client_cert
      - migrator_client_key
```

Add to the top-level `secrets`:

```yaml
  app_client_cert:
    file: ./secrets/app_client.crt
  app_client_key:
    file: ./secrets/app_client.key
  migrator_client_cert:
    file: ./secrets/migrator_client.crt
  migrator_client_key:
    file: ./secrets/migrator_client.key
```

If `pg_hba.conf` uses `cert`, remove `DATABASE_PASSWORD_FILE` and the password secrets.

Run `docker compose config --quiet`, then `docker compose up -d`, and
[check it works](#5-check-it-works).

## Other database settings

**TLS mode.** Set `DATABASE_TLS` in `x-database` to `require` or `disable`. Then remove
`DATABASE_CA_FILE`, the `database_ca` secret from both services, and its entry in the top-level
`secrets`. See [TLS modes](README.md#tls-modes).

**Password in the environment.** Replace `DATABASE_PASSWORD_FILE` with `DATABASE_PASSWORD`, and
remove the password secret. Compose fills `${...}` from the shell or from a `.env` file next to
`compose.yaml`, so the password stays out of `compose.yaml`:

```yaml
  server:
    environment:
      DATABASE_PASSWORD: ${MEM_APP_DATABASE_PASSWORD:?set MEM_APP_DATABASE_PASSWORD}
  migrate:
    environment:
      DATABASE_PASSWORD: ${MEM_MIGRATOR_DATABASE_PASSWORD:?set MEM_MIGRATOR_DATABASE_PASSWORD}
```

```sh
# /srv/mem/.env
MEM_APP_DATABASE_PASSWORD=...
MEM_MIGRATOR_DATABASE_PASSWORD=...
```

Keep `.env` mode `0600`. See [Passwords in the environment](README.md#passwords-in-the-environment).

## Without nginx-proxy

To use another reverse proxy, remove `VIRTUAL_HOST`, `VIRTUAL_PORT`, `LETSENCRYPT_HOST`, the
`networks` entries, and the top-level `networks`. Then publish the port to the app host only:

```yaml
  server:
    ports:
      - 127.0.0.1:3000:3000
```

Set up your proxy as in the Docker guide's
[Put it behind your proxy](docker.md#5-put-it-behind-your-proxy), and check it with
`curl -fsS http://127.0.0.1:3000/healthz`.

## Silent pushes

After you [create the APNs key](README.md#silent-pushes-optional), add to `server` in
`compose.yaml`, with your key ID and team ID:

```yaml
    environment:
      MEM_APNS_KEY_FILE: /run/secrets/apns_key
      MEM_APNS_KEY_ID: ABC123DEFG
      MEM_APNS_TEAM_ID: TEAM123456
    secrets:
      - apns_key
```

Add to the top-level `secrets`:

```yaml
  apns_key:
    file: ./secrets/apns_key.p8
```

Run `docker compose up -d`, and check `docker compose logs server` no longer says
`MEM_APNS_KEY_FILE is not set`.

## Upgrading

Change the tag in `x-mem` to the new `sha-` tag, then:

```sh
docker compose pull
docker compose run --rm migrate
docker compose up -d
```

Then [check it works](#5-check-it-works).
