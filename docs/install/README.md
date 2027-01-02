# Installing mem

mem runs as one container, next to a Postgres container, behind a reverse proxy that terminates
HTTPS. Pick the guide for how you run containers:

- [Docker Compose](docker-compose.md)
- [Docker](docker.md)

Each guide gets mem running with the fewest steps, and stands on its own.

## Create your account

mem has a single user, the owner. After the migrations have run, and before you start the server,
create it with `bootstrap-owner`. With Docker Compose:

```sh
docker compose run --rm server node dist/bin/bootstrap-owner.js
```

With Docker, run the image with `docker run --rm -it`, the same settings as the server, and the
command `node dist/bin/bootstrap-owner.js`. The Docker guide's
[Create your account](docker.md#5-create-your-account) step has the full command.

It asks for:

1. Your name.
2. A password of at least 12 characters, twice.
3. A code from your authenticator app. It first prints an `otpauth://` link, and the secret to
   enter by hand, for you to add to the app.

Then it prints your recovery codes. Each works once in place of an authenticator code, and they
aren't shown again, so store them somewhere other than your phone.

It creates nothing if the passwords or the code don't match, so you can run it again. Once an
owner exists, it refuses with `An owner already exists`.

## Add-ons

Once the base install works, add what you need:

- [A database on another host](remote-postgres.md), with TLS.
- [Mutual TLS with Postgres](postgres-mtls.md), once the database is on another host.
- [Secrets as files](docker-secrets.md), instead of environment variables.
- [Silent pushes](silent-pushes.md), so the iOS and Watch apps sync in the background.

[Reference](reference.md) lists every setting, how the container is locked down, and the
maintenance the server does itself.
