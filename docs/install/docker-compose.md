# Installing with Docker Compose

This guide runs mem and Postgres in one Compose project, behind a reverse proxy that terminates
HTTPS: either [nginx-proxy](https://github.com/nginx-proxy/nginx-proxy) or
[Caddy](https://caddyserver.com).

Replace these examples with your own:

- `mem.example.com`: the public host name of mem.
- `sha-abc1234`: the image tag. CI publishes `ghcr.io/madpilot/mem` from `main`, tagged `latest`
  and `sha-<commit>`. Pin a `sha-` tag, so a restart never changes the version you run.

## 1. Generate the values

Run each command, and keep its output for the next steps:

```sh
openssl rand -hex 24      # YOUR_POSTGRES_PASSWORD
openssl rand -hex 24      # YOUR_MIGRATOR_PASSWORD
openssl rand -hex 24      # YOUR_APP_PASSWORD
openssl rand -hex 32      # YOUR_COOKIE_KEY
openssl rand -base64 32   # YOUR_TOTP_KEY
```

The ID token signing key is a JSON Web Key Set. Generate it with the image's Node:

```sh
docker run --rm --entrypoint node ghcr.io/madpilot/mem:sha-abc1234 --input-type=module -e "
  import { generateKeyPairSync, randomUUID } from 'node:crypto';
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = { ...privateKey.export({ format: 'jwk' }), kid: randomUUID(), use: 'sig', alg: 'RS256' };
  console.log(JSON.stringify({ keys: [key] }));
"
```

It prints one line of JSON: `YOUR_JWKS`.

Keep the values somewhere safe. Losing `YOUR_TOTP_KEY` makes the stored authenticator secret
unreadable, and changing `YOUR_JWKS` or `YOUR_COOKIE_KEY` signs out every client.

## 2. Write `compose.yaml`

Create a directory for mem, and save this in it as `compose.yaml`, with your values:

```yaml
name: mem

services:
  postgres:
    image: postgres:18-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: mem
      POSTGRES_PASSWORD: YOUR_POSTGRES_PASSWORD
    volumes:
      - postgres:/var/lib/postgresql

  server:
    image: ghcr.io/madpilot/mem:sha-abc1234
    restart: unless-stopped
    depends_on:
      - postgres
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      DATABASE_HOST: postgres
      DATABASE_USER: mem_app
      DATABASE_PASSWORD: YOUR_APP_PASSWORD
      MEM_PUBLIC_URL: https://mem.example.com
      MEM_TRUST_PROXY: 1
      MEM_COOKIE_KEYS: YOUR_COOKIE_KEY
      MEM_TOTP_KEY: 'YOUR_TOTP_KEY'
      MEM_JWKS: 'YOUR_JWKS'

volumes:
  postgres:
```

Keep the single quotes around `YOUR_TOTP_KEY` and `YOUR_JWKS`: they stop YAML reading the JSON
and base64 characters.

## 3. Connect the proxy

Follow the section for your proxy.

### nginx-proxy

This assumes nginx-proxy and acme-companion already run on a Docker network called `proxy`. Add
to the `server` service:

```yaml
    environment:
      # ...the settings from step 2, then:
      VIRTUAL_HOST: mem.example.com
      VIRTUAL_PORT: 3000
      LETSENCRYPT_HOST: mem.example.com
    networks:
      - default
      - proxy
```

And at the end of the file:

```yaml
networks:
  proxy:
    external: true
```

The server stays on `default` to reach Postgres, and joins `proxy` so nginx-proxy can reach it.

### Caddy

This assumes Caddy is installed on the host. Add to the `server` service, so only the host can
reach it:

```yaml
    ports:
      - 127.0.0.1:3000:3000
```

Add to your `Caddyfile`, then reload Caddy:

```
mem.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy gets the certificate and sets `X-Forwarded-For` itself.

## 4. Create the database roles

mem uses two roles. `mem_migrator` owns the schema and runs migrations. `mem_app` is the role the
server runs as: it reads and writes rows, but can't change the schema.

Start Postgres, and open `psql` in it:

```sh
docker compose up -d postgres
docker compose exec postgres psql -U postgres -d mem
```

Run:

```sql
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

Then set each password. `\password` prompts for it: enter `YOUR_MIGRATOR_PASSWORD`, then
`YOUR_APP_PASSWORD`:

```sql
\password mem_migrator
\password mem_app
\q
```

## 5. Create the schema

Run the migrations as `mem_migrator`. This starts a one-off container from the `server` service,
with the migration role in place of the server's:

```sh
docker compose run --rm \
  -e DATABASE_USER=mem_migrator -e DATABASE_PASSWORD=YOUR_MIGRATOR_PASSWORD \
  server node dist/bin/migrate.js
```

Each migration prints a `Success:` line.

## 6. Create your account

mem has a single user, the owner. Create it with `bootstrap-owner`, which runs once, before the
server starts:

```sh
docker compose run --rm server node dist/bin/bootstrap-owner.js
```

It asks for your name and password, prints an `otpauth://` link and the secret for your
authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 7. Start the server

```sh
docker compose up -d
```

## 8. Check it works

Check the server is healthy. Its status shows `(healthy)` about 10 seconds after it starts:

```sh
docker compose ps server
```

If it shows `(unhealthy)` or keeps restarting, the logs name the setting it can't use or the
database error:

```sh
docker compose logs server
```

Check the server answers, then check it answers through the proxy:

```sh
docker compose exec server node -e \
  "fetch('http://127.0.0.1:3000/healthz').then(async (r) => console.log(await r.text()))"
curl -fsS https://mem.example.com/healthz
```

Both print `{"status":"ok"}`. If only the second fails, the problem is in the proxy. With
nginx-proxy, the certificate can take a minute to arrive the first time.

Finally, sign in from the CLI, and add and list a task:

```sh
npm install --global @madpilot/mem
mem login https://mem.example.com
mem add "Check mem works today"
mem today
```

## Upgrading

Change the `server` image to the new tag, then run the migrations before the new server starts.
Migrations only add to the schema, so the old server keeps working while they run:

```sh
docker compose pull server
docker compose run --rm \
  -e DATABASE_USER=mem_migrator -e DATABASE_PASSWORD=YOUR_MIGRATOR_PASSWORD \
  server node dist/bin/migrate.js
docker compose up -d
```

## Next

- [A database on another host](remote-postgres.md)
- [Secrets as files](docker-secrets.md)
- [Silent pushes](silent-pushes.md)
- [Reference](reference.md)
