# Installing with Docker Compose

This guide runs mem as a Compose project behind
[nginx-proxy](https://github.com/nginx-proxy/nginx-proxy), which terminates TLS, and
acme-companion, which gets its certificate. It assumes the app host already runs both on a Docker
network called `proxy`.

Finish [Installing mem](README.md) first: you need the `deploy` directory with its `secrets/`, and
a database host that accepts the two roles.

Run every command from inside the `deploy` directory.

## 1. Write the settings file

Copy `.env.example` to `.env`, and set:

- `MEM_HOST`: the public host name. nginx-proxy routes it to the server, and acme-companion gets
  its certificate.
- `DATABASE_HOST`: the Postgres host.
- `MEM_VERSION`: the image's `sha-` tag.

`compose.yaml` mounts each file in `secrets/` with Docker secrets, and sets `MEM_TRUST_PROXY` to 1
for nginx-proxy.

## 2. Create the schema and the owner

```sh
docker compose run --rm migrate
docker compose run --rm -it server node dist/bin/bootstrap-owner.js
```

`migrate` connects as `mem_migrator`, and `server` as `mem_app`.

`bootstrap-owner` asks for your name and password, prints an `otpauth://` link and the secret for
your authenticator app, checks a code from it, and prints recovery codes. Store the recovery codes
somewhere other than your phone.

## 3. Start the server

```sh
docker compose up -d
```

Check it started with `docker compose ps`: the status shows `healthy` once the server answers its
health check. Then [check it works](README.md#check-it-works) from the CLI.

## Other database settings

Set these in `.env`:

- `DATABASE_TLS`: `verify-full` (default), `require` or `disable`. See
  [TLS modes](README.md#tls-modes). Compose still mounts `secrets/database_ca.crt`, so with
  `require` or `disable` the file must exist, though it can be empty.
- `MEM_APP_DATABASE_PASSWORD` and `MEM_MIGRATOR_DATABASE_PASSWORD`: the role passwords, passed to
  the containers as `DATABASE_PASSWORD`. They win over the files in `secrets/`, which must still
  exist because Compose mounts them. See
  [Passwords in the environment](README.md#passwords-in-the-environment).

## Mutual TLS

After you [issue the client certificates](README.md#mutual-tls-optional) and copy them to
`secrets/`, uncomment this line in `.env`:

```sh
COMPOSE_FILE=compose.yaml:compose.mtls.yaml
```

[`compose.mtls.yaml`](../../deploy/compose.mtls.yaml) gives `server` the `mem_app` certificate
and `migrate` the `mem_migrator` one. Run `docker compose up -d` to restart the server with it.

The password settings stay in place. If `pg_hba.conf` uses `cert`, Postgres doesn't ask for the
password, so the server doesn't send it.

## Silent pushes

After you [create the APNs key](README.md#silent-pushes-optional), add a `compose.override.yaml`
next to `compose.yaml`, with your key ID and team ID:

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

Compose reads `compose.override.yaml` on its own only while `COMPOSE_FILE` is unset. If you turned
on mutual TLS, add it to the list:

```sh
COMPOSE_FILE=compose.yaml:compose.mtls.yaml:compose.override.yaml
```

Then run `docker compose up -d`.

## Upgrading

```sh
# Set MEM_VERSION in .env to the new sha- tag, then:
docker compose pull
docker compose run --rm migrate
docker compose up -d
```
