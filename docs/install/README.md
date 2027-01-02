# Installing mem

mem runs as one container, next to a Postgres container, behind a reverse proxy that terminates
HTTPS. Pick the guide for how you run containers:

- [Docker Compose](docker-compose.md)
- [Docker](docker.md)

Each guide gets mem running with the fewest steps, and stands on its own. Once it works, add what
you need:

- [A database on another host](remote-postgres.md), with TLS.
- [Mutual TLS with Postgres](postgres-mtls.md), once the database is on another host.
- [Secrets as files](docker-secrets.md), instead of environment variables.
- [Silent pushes](silent-pushes.md), so the iOS and Watch apps sync in the background.

[Reference](reference.md) lists every setting, how the container is locked down, and the
maintenance the server does itself.
