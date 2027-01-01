# Installing with Docker

This guide runs mem with `docker run`, behind a reverse proxy you already have on the app host.
Finish [Installing mem](README.md) first: you need `/srv/mem/secrets`, and a database the app host
can reach as both roles.

Run every command from `/srv/mem`.

## 1. Write the settings file

Both containers, the migration and the server, share the database settings. Put them in
`/srv/mem/mem.env`:

```sh
cat > mem.env <<'ENV'
DATABASE_HOST=db.example.com
DATABASE_PORT=5432
DATABASE_NAME=mem
DATABASE_TLS=verify-full
DATABASE_CA_FILE=/run/secrets/database_ca
ENV
```

Plain `docker run` has no Docker secrets, so each secret is bind-mounted read-only into
`/run/secrets`. Mount the files one at a time: if you mount the whole `secrets` directory, its
mode, `0700`, keeps the container's user out.

## 2. Create the schema

Run the migrations as `mem_migrator`:

```sh
docker run --rm \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file mem.env \
  -e DATABASE_USER=mem_migrator \
  -e DATABASE_PASSWORD_FILE=/run/secrets/migrator_password \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/migrator_password:/run/secrets/migrator_password:ro" \
  ghcr.io/madpilot/mem:sha-abc1234 node dist/bin/migrate.js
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

This container gets the same settings and secrets as the server in step 4. It needs `-it` to ask
for your details:

```sh
docker run --rm -it \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file mem.env \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD_FILE=/run/secrets/app_password \
  -e MEM_PUBLIC_URL=https://mem.example.com \
  -e MEM_COOKIE_KEYS_FILE=/run/secrets/cookie_keys \
  -e MEM_JWKS_FILE=/run/secrets/jwks \
  -e MEM_TOTP_KEY_FILE=/run/secrets/totp_key \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/app_password:/run/secrets/app_password:ro" \
  -v "$PWD/secrets/cookie_keys:/run/secrets/cookie_keys:ro" \
  -v "$PWD/secrets/jwks.json:/run/secrets/jwks:ro" \
  -v "$PWD/secrets/totp_key:/run/secrets/totp_key:ro" \
  ghcr.io/madpilot/mem:sha-abc1234 node dist/bin/bootstrap-owner.js
```

`bootstrap-owner` asks for your name and password, prints an `otpauth://` link and the secret for
your authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 4. Start the server

```sh
docker run -d --name mem --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:3000:3000 \
  --env-file mem.env \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD_FILE=/run/secrets/app_password \
  -e MEM_PUBLIC_URL=https://mem.example.com \
  -e MEM_TRUST_PROXY=1 \
  -e MEM_COOKIE_KEYS_FILE=/run/secrets/cookie_keys \
  -e MEM_JWKS_FILE=/run/secrets/jwks \
  -e MEM_TOTP_KEY_FILE=/run/secrets/totp_key \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/app_password:/run/secrets/app_password:ro" \
  -v "$PWD/secrets/cookie_keys:/run/secrets/cookie_keys:ro" \
  -v "$PWD/secrets/jwks.json:/run/secrets/jwks:ro" \
  -v "$PWD/secrets/totp_key:/run/secrets/totp_key:ro" \
  ghcr.io/madpilot/mem:sha-abc1234
```

The server listens on `127.0.0.1:3000`, so only the app host can reach it. If your proxy runs in a
container, drop `-p` and put both containers on the same Docker network with `--network`.

## 5. Put it behind your proxy

Point your reverse proxy at `127.0.0.1:3000`, and have it terminate TLS for `mem.example.com` and
set `X-Forwarded-For`. It must also pass WebSocket upgrades, which the apps use for live sync. For
nginx:

```nginx
server {
    listen 443 ssl;
    server_name mem.example.com;
    # ssl_certificate and ssl_certificate_key for mem.example.com

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}

# In the http block:
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
```

`MEM_TRUST_PROXY=1` assumes exactly one proxy in front of the server. See
[How the container is locked down](README.md#how-the-container-is-locked-down).

## 6. Check it works

Check the container is healthy. The status shows `(healthy)` about 10 seconds after it starts:

```sh
docker ps --filter name=mem --format '{{.Names}}: {{.Status}}'
```

```
mem: Up 2 minutes (healthy)
```

If it shows `(unhealthy)` or keeps restarting, read the logs. The server names the setting it
can't use, or the database error:

```sh
docker logs mem
```

Check the server answers directly, then through your proxy:

```sh
curl -fsS http://127.0.0.1:3000/healthz
curl -fsS https://mem.example.com/healthz
```

Both print `{"status":"ok"}`. If only the second fails, the problem is in the proxy.

Finally, sign in from the CLI, and add and list a task:

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Check mem works today"
mem today
```

## Mutual TLS

After you [issue the client certificates](README.md#mutual-tls-optional), add their settings and
mounts to each `docker run`.

For the migration:

```sh
  -e DATABASE_CLIENT_CERT_FILE=/run/secrets/client_cert \
  -e DATABASE_CLIENT_KEY_FILE=/run/secrets/client_key \
  -v "$PWD/secrets/migrator_client.crt:/run/secrets/client_cert:ro" \
  -v "$PWD/secrets/migrator_client.key:/run/secrets/client_key:ro" \
```

For `bootstrap-owner` and the server:

```sh
  -e DATABASE_CLIENT_CERT_FILE=/run/secrets/client_cert \
  -e DATABASE_CLIENT_KEY_FILE=/run/secrets/client_key \
  -v "$PWD/secrets/app_client.crt:/run/secrets/client_cert:ro" \
  -v "$PWD/secrets/app_client.key:/run/secrets/client_key:ro" \
```

If `pg_hba.conf` uses `cert`, also drop `DATABASE_PASSWORD_FILE` and the password mount.

## Other database settings

- **TLS mode.** Set `DATABASE_TLS` in `mem.env` to `require` or `disable`, and drop
  `DATABASE_CA_FILE` from `mem.env` and the CA mount from each command. See
  [TLS modes](README.md#tls-modes).
- **Password in the environment.** Replace `DATABASE_PASSWORD_FILE` and its mount with
  `-e DATABASE_PASSWORD`. With no value, Docker takes it from your shell, so it stays out of the
  command line:

  ```sh
  export DATABASE_PASSWORD="$(cat secrets/app_password)"
  ```

  See [Passwords in the environment](README.md#passwords-in-the-environment).

## Silent pushes

After you [create the APNs key](README.md#silent-pushes-optional), add these to the server's
`docker run`, with your key ID and team ID:

```sh
  -e MEM_APNS_KEY_FILE=/run/secrets/apns_key \
  -e MEM_APNS_KEY_ID=ABC123DEFG \
  -e MEM_APNS_TEAM_ID=TEAM123456 \
  -v "$PWD/secrets/apns_key.p8:/run/secrets/apns_key:ro" \
```

Check `docker logs mem` no longer says `MEM_APNS_KEY_FILE is not set`.

## Upgrading

1. Pull the new tag:

   ```sh
   docker pull ghcr.io/madpilot/mem:sha-def5678
   ```

2. Run the migration from [step 2](#2-create-the-schema) with the new tag.
3. Replace the server:

   ```sh
   docker stop mem && docker rm mem
   ```

   Then run the command from [step 4](#4-start-the-server) with the new tag, and
   [check it works](#6-check-it-works).
