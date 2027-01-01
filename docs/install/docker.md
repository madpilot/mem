# Installing with Docker

This guide runs mem with `docker run`, behind a reverse proxy you already have on the app host.
Finish [Installing mem](README.md) first: you need the `deploy` directory with its `secrets/`, and
a database host that accepts the two roles.

Run every command from inside the `deploy` directory.

## 1. Write the settings file

Create `mem.env` with the settings both containers share. Replace the host names and set the
image tag you want to run:

```sh
cat > mem.env <<'ENV'
DATABASE_HOST=db.example.com
DATABASE_PORT=5432
DATABASE_NAME=mem
DATABASE_TLS=verify-full
DATABASE_CA_FILE=/run/secrets/database_ca
ENV
export MEM_IMAGE=ghcr.io/madpilot/mem:sha-abc1234
export MEM_HOST=mem.example.com
```

Plain `docker run` has no Docker secrets, so each secret is bind-mounted read-only into
`/run/secrets`. Mount the files one at a time: mounting the whole `secrets` directory fails,
because its mode, `0700`, keeps the container's user out.

## 2. Create the schema and the owner

Run the migrations as `mem_migrator`:

```sh
docker run --rm \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file mem.env \
  -e DATABASE_USER=mem_migrator \
  -e DATABASE_PASSWORD_FILE=/run/secrets/migrator_password \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/migrator_password:/run/secrets/migrator_password:ro" \
  "$MEM_IMAGE" node dist/bin/migrate.js
```

Then create the owner account. This command and the server in step 3 share the same settings and
mounts; only the command and the flags for the terminal differ:

```sh
docker run --rm -it \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file mem.env \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD_FILE=/run/secrets/app_password \
  -e MEM_PUBLIC_URL="https://$MEM_HOST" \
  -e MEM_COOKIE_KEYS_FILE=/run/secrets/cookie_keys \
  -e MEM_JWKS_FILE=/run/secrets/jwks \
  -e MEM_TOTP_KEY_FILE=/run/secrets/totp_key \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/app_password:/run/secrets/app_password:ro" \
  -v "$PWD/secrets/cookie_keys:/run/secrets/cookie_keys:ro" \
  -v "$PWD/secrets/jwks.json:/run/secrets/jwks:ro" \
  -v "$PWD/secrets/totp_key:/run/secrets/totp_key:ro" \
  "$MEM_IMAGE" node dist/bin/bootstrap-owner.js
```

`bootstrap-owner` asks for your name and password, prints an `otpauth://` link and the secret for
your authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 3. Start the server

```sh
docker run -d --name mem --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:3000:3000 \
  --env-file mem.env \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD_FILE=/run/secrets/app_password \
  -e MEM_PUBLIC_URL="https://$MEM_HOST" \
  -e MEM_TRUST_PROXY=1 \
  -e MEM_COOKIE_KEYS_FILE=/run/secrets/cookie_keys \
  -e MEM_JWKS_FILE=/run/secrets/jwks \
  -e MEM_TOTP_KEY_FILE=/run/secrets/totp_key \
  -v "$PWD/secrets/database_ca.crt:/run/secrets/database_ca:ro" \
  -v "$PWD/secrets/app_password:/run/secrets/app_password:ro" \
  -v "$PWD/secrets/cookie_keys:/run/secrets/cookie_keys:ro" \
  -v "$PWD/secrets/jwks.json:/run/secrets/jwks:ro" \
  -v "$PWD/secrets/totp_key:/run/secrets/totp_key:ro" \
  "$MEM_IMAGE"
```

The server listens on `127.0.0.1:3000`, so only the host can reach it. Point your reverse proxy at
that address, and have it terminate TLS for `$MEM_HOST` and set `X-Forwarded-For`. If your proxy
runs in a container, drop `-p` and put both containers on the same Docker network with
`--network` instead.

`MEM_TRUST_PROXY=1` assumes exactly one proxy in front of the server. See
[How the container is locked down](README.md#how-the-container-is-locked-down).

Check it started with `docker ps`: the status shows `healthy` once the server answers its health
check. Then [check it works](README.md#check-it-works) from the CLI.

## Mutual TLS

After you [issue the client certificates](README.md#mutual-tls-optional), add their settings and
mounts to each command.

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

If `pg_hba.conf` uses `cert`, you can also drop `DATABASE_PASSWORD_FILE` and the password mount.

## Other database settings

- To pass a password as an environment variable, replace the `DATABASE_PASSWORD_FILE` setting and
  its mount with `-e DATABASE_PASSWORD`, which takes the value from your shell without writing it
  into the command. See [Passwords in the environment](README.md#passwords-in-the-environment).
- To change the TLS mode, set `DATABASE_TLS` in `mem.env`. With `require` or `disable`, drop
  `DATABASE_CA_FILE` and the CA mount. See [TLS modes](README.md#tls-modes).

## Silent pushes

After you [create the APNs key](README.md#silent-pushes-optional), add these to the server's
`docker run`, with your key ID and team ID:

```sh
  -e MEM_APNS_KEY_FILE=/run/secrets/apns_key \
  -e MEM_APNS_KEY_ID=ABC123DEFG \
  -e MEM_APNS_TEAM_ID=TEAM123456 \
  -v "$PWD/secrets/apns_key.p8:/run/secrets/apns_key:ro" \
```

## Upgrading

1. Set `MEM_IMAGE` to the new `sha-` tag, and pull it:

   ```sh
   docker pull "$MEM_IMAGE"
   ```

2. Run the migration command from [step 2](#2-create-the-schema-and-the-owner).
3. Replace the server:

   ```sh
   docker stop mem && docker rm mem
   ```

   Then run the command from [step 3](#3-start-the-server) again.
