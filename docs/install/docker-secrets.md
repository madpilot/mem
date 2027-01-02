# Secrets as files

The base guides pass every secret as an environment variable. Those show up in `docker inspect`,
and can end up in crash reports and logs. Mounting each secret as a file keeps it out of the
container's settings.

Every secret setting has a `_FILE` twin that names a file to read instead:

| Variable | File variable |
| --- | --- |
| `DATABASE_PASSWORD` | `DATABASE_PASSWORD_FILE` |
| `MEM_COOKIE_KEYS` | `MEM_COOKIE_KEYS_FILE` (one key a line) |
| `MEM_JWKS` | `MEM_JWKS_FILE` |
| `MEM_TOTP_KEY` | `MEM_TOTP_KEY_FILE` |
| `MEM_APNS_KEY` | `MEM_APNS_KEY_FILE` |

If both are set, the variable wins, so remove the variable when you add the file.

## 1. Write the secrets to files

Next to your `compose.yaml`, or in the directory you run `docker` from, put your existing values in
files:

```sh
mkdir secrets
chmod 700 secrets
umask 022
printf '%s\n' 'YOUR_APP_PASSWORD' > secrets/app_password
printf '%s\n' 'YOUR_MIGRATOR_PASSWORD' > secrets/migrator_password
printf '%s\n' 'YOUR_COOKIE_KEY' > secrets/cookie_keys
printf '%s\n' 'YOUR_TOTP_KEY' > secrets/totp_key
printf '%s\n' 'YOUR_JWKS' > secrets/jwks.json
```

The server runs as a non-root user, and Docker mounts each file with its own owner and mode, so
the files must be readable by everyone (mode `0644`). The `secrets` directory's mode, `0700`, is
what keeps other users on the host out.

Check they're all there, and readable by everyone:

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

## 2. Mount them

### Docker Compose

Replace the secret variables on the `server` service with `_FILE` variables and Docker secrets.
Compose mounts each secret at `/run/secrets/<name>`:

```yaml
  server:
    environment:
      DATABASE_PASSWORD_FILE: /run/secrets/app_password
      MEM_COOKIE_KEYS_FILE: /run/secrets/cookie_keys
      MEM_TOTP_KEY_FILE: /run/secrets/totp_key
      MEM_JWKS_FILE: /run/secrets/jwks
      # ...the rest of the settings, without the secret variables
    secrets:
      - app_password
      - cookie_keys
      - totp_key
      - jwks
```

At the end of the file:

```yaml
secrets:
  app_password:
    file: ./secrets/app_password
  cookie_keys:
    file: ./secrets/cookie_keys
  totp_key:
    file: ./secrets/totp_key
  jwks:
    file: ./secrets/jwks.json
```

Check Compose finds every file:

```sh
docker compose config --quiet && echo OK
```

The migration needs the migrator's password in place of the server's. `docker compose run` can't
add a secret, so mount the file over the server's:

```sh
docker compose run --rm -e DATABASE_USER=mem_migrator \
  -v "$PWD/secrets/migrator_password:/run/secrets/app_password:ro" \
  server node dist/bin/migrate.js
```

### Docker

`docker run` has no secrets, so bind-mount each file. Mount them one at a time: if you mount the
whole `secrets` directory, its mode keeps the container's user out. In the `bootstrap-owner` and
server commands, replace the secret `-e` flags with:

```sh
  -e DATABASE_PASSWORD_FILE=/run/secrets/app_password \
  -e MEM_COOKIE_KEYS_FILE=/run/secrets/cookie_keys \
  -e MEM_TOTP_KEY_FILE=/run/secrets/totp_key \
  -e MEM_JWKS_FILE=/run/secrets/jwks \
  -v "$PWD/secrets/app_password:/run/secrets/app_password:ro" \
  -v "$PWD/secrets/cookie_keys:/run/secrets/cookie_keys:ro" \
  -v "$PWD/secrets/totp_key:/run/secrets/totp_key:ro" \
  -v "$PWD/secrets/jwks.json:/run/secrets/jwks:ro" \
```

In the migration command, replace `-e DATABASE_PASSWORD=...` with:

```sh
  -e DATABASE_PASSWORD_FILE=/run/secrets/migrator_password \
  -v "$PWD/secrets/migrator_password:/run/secrets/migrator_password:ro" \
```

## 3. Check it works

Restart the server, then check no secret is left in its settings. This prints nothing:

```sh
docker inspect mem-server-1 --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^(DATABASE_PASSWORD|MEM_COOKIE_KEYS|MEM_TOTP_KEY|MEM_JWKS|MEM_APNS_KEY)='
```

With plain Docker, the container is `mem` rather than `mem-server-1`. Then run the base guide's
health and `/healthz` checks.

Back up `secrets/` somewhere safe. Losing `totp_key` makes the stored authenticator secret
unreadable, and losing `jwks.json` or `cookie_keys` signs out every client.
