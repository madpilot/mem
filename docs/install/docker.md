# Installing with Docker

This guide runs mem and Postgres with `docker run`, on a Docker network of their own, behind a
reverse proxy that terminates HTTPS: either
[nginx-proxy](https://github.com/nginx-proxy/nginx-proxy) or [Caddy](https://caddyserver.com).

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

## 2. Start Postgres

Create a network for mem and its database, then start Postgres on it:

```sh
docker network create mem
docker run -d --name mem-postgres --network mem --restart unless-stopped \
  -e POSTGRES_DB=mem \
  -e POSTGRES_PASSWORD=YOUR_POSTGRES_PASSWORD \
  -v mem-postgres:/var/lib/postgresql \
  postgres:18-alpine
```

## 3. Create the database roles

mem uses two roles. `mem_migrator` owns the schema and runs migrations. `mem_app` is the role the
server runs as: it reads and writes rows, but can't change the schema.

Open `psql` in the Postgres container:

```sh
docker exec -it mem-postgres psql -U postgres -d mem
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

## 4. Create the schema

Run the migrations as `mem_migrator`:

```sh
docker run --rm --network mem \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e DATABASE_HOST=mem-postgres \
  -e DATABASE_USER=mem_migrator \
  -e DATABASE_PASSWORD=YOUR_MIGRATOR_PASSWORD \
  ghcr.io/madpilot/mem:sha-abc1234 node dist/bin/migrate.js
```

Each migration prints a `Success:` line.

## 5. Create your account

mem has a single user, the owner. Create it with `bootstrap-owner`, which runs once, before the
server starts. This command takes the same settings as the server:

```sh
docker run --rm -it --network mem \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e DATABASE_HOST=mem-postgres \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD=YOUR_APP_PASSWORD \
  -e MEM_PUBLIC_URL=https://mem.example.com \
  -e MEM_COOKIE_KEYS=YOUR_COOKIE_KEY \
  -e MEM_TOTP_KEY='YOUR_TOTP_KEY' \
  -e MEM_JWKS='YOUR_JWKS' \
  ghcr.io/madpilot/mem:sha-abc1234 node dist/bin/bootstrap-owner.js
```

It asks for your name and password, prints an `otpauth://` link and the secret for your
authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 6. Start the server

Follow the section for your proxy.

### nginx-proxy

This assumes nginx-proxy and acme-companion already run on a Docker network called `proxy`. Start
the server on the `mem` network, then connect it to `proxy` too:

```sh
docker run -d --name mem --network mem --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -e DATABASE_HOST=mem-postgres \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD=YOUR_APP_PASSWORD \
  -e MEM_PUBLIC_URL=https://mem.example.com \
  -e MEM_TRUST_PROXY=1 \
  -e MEM_COOKIE_KEYS=YOUR_COOKIE_KEY \
  -e MEM_TOTP_KEY='YOUR_TOTP_KEY' \
  -e MEM_JWKS='YOUR_JWKS' \
  -e VIRTUAL_HOST=mem.example.com \
  -e VIRTUAL_PORT=3000 \
  -e LETSENCRYPT_HOST=mem.example.com \
  ghcr.io/madpilot/mem:sha-abc1234
docker network connect proxy mem
```

### Caddy

This assumes Caddy is installed on the host. Start the server, published to the host only:

```sh
docker run -d --name mem --network mem --restart unless-stopped \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  -p 127.0.0.1:3000:3000 \
  -e DATABASE_HOST=mem-postgres \
  -e DATABASE_USER=mem_app \
  -e DATABASE_PASSWORD=YOUR_APP_PASSWORD \
  -e MEM_PUBLIC_URL=https://mem.example.com \
  -e MEM_TRUST_PROXY=1 \
  -e MEM_COOKIE_KEYS=YOUR_COOKIE_KEY \
  -e MEM_TOTP_KEY='YOUR_TOTP_KEY' \
  -e MEM_JWKS='YOUR_JWKS' \
  ghcr.io/madpilot/mem:sha-abc1234
```

Add to your `Caddyfile`, then reload Caddy:

```
mem.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy gets the certificate and sets `X-Forwarded-For` itself.

## 7. Check it works

Check the server is healthy. Its status shows `(healthy)` about 10 seconds after it starts:

```sh
docker ps --filter 'name=^mem$' --format '{{.Names}}: {{.Status}}'
```

If it shows `(unhealthy)` or keeps restarting, the logs name the setting it can't use or the
database error:

```sh
docker logs mem
```

Check the server answers, then check it answers through the proxy:

```sh
docker exec mem node -e \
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

1. Pull the new tag:

   ```sh
   docker pull ghcr.io/madpilot/mem:sha-def5678
   ```

2. Run the migration command from [step 4](#4-create-the-schema) with the new tag.
   Migrations only add to the schema, so the old server keeps working while they run.
3. Replace the server:

   ```sh
   docker stop mem && docker rm mem
   ```

   Then run the command from [step 6](#6-start-the-server) with the new tag.

## Next

- [A database on another host](remote-postgres.md)
- [Secrets as files](docker-secrets.md)
- [Silent pushes](silent-pushes.md)
- [Reference](reference.md)
