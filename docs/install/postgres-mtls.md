# Mutual TLS with Postgres

With mutual TLS, the server presents a client certificate as well as a password, and Postgres
checks it against a CA before it accepts the connection. A stolen password is then useless
without the matching key.

Start from a working [database on another host](remote-postgres.md), with `DATABASE_TLS` set to
`verify-full` or `require`. The server refuses to start with a client certificate and
`DATABASE_TLS=disable`.

## 1. Issue the client certificates

Issue one certificate for each role, with the role name as its common name. Postgres matches the
common name to the role, so one role's certificate can't connect as the other. This uses the CA
from [Give Postgres a certificate](remote-postgres.md#1-give-postgres-a-certificate); a separate
CA works too.

```sh
for role in mem_migrator mem_app; do
  openssl req -newkey rsa:2048 -sha256 -nodes -subj "/CN=$role" \
    -keyout "$role.key" -out "$role.csr"
  openssl x509 -req -sha256 -days 825 -in "$role.csr" \
    -CA ca.crt -CAkey ca.key -CAcreateserial -out "$role.crt"
done
```

Copy `mem_migrator.crt`, `mem_migrator.key`, `mem_app.crt` and `mem_app.key` to the app host,
next to `database_ca.crt`. The server runs as a non-root user, so the keys must be readable by
everyone (mode `0644`). Keep them in a directory with mode `0700`, so other users on the host
can't reach them.

## 2. Configure Postgres

On the database host, install the CA that signed the client certificates:

```sh
sudo install -o postgres -g postgres -m 644 ca.crt /etc/postgresql/ssl/
```

In `postgresql.conf`:

```
ssl_ca_file = '/etc/postgresql/ssl/ca.crt'
```

In `pg_hba.conf`, replace the line from the remote database guide with one of these:

```
# The certificate and the password.
hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256  clientcert=verify-full

# The certificate alone.
hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  cert
```

With `cert`, the server needs no password: leave `DATABASE_PASSWORD` out.

Reload Postgres:

```sh
sudo -u postgres psql -c 'SELECT pg_reload_conf();'
```

## 3. Check the certificates from the app host

Connect as each role with its certificate. `libpq` refuses a key file that other users can read,
so the command copies the key to mode `0600` inside the container first. It prompts for the role's
password, unless `pg_hba.conf` uses `cert`:

```sh
for role in mem_migrator mem_app; do
  docker run --rm -it --user 65534:65534 -e ROLE="$role" \
    -v "$PWD/database_ca.crt:/certs/ca.crt:ro" \
    -v "$PWD/$role.crt:/certs/client.crt:ro" \
    -v "$PWD/$role.key:/certs/client.key:ro" \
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

Run the `psql` check from
[the remote database guide](remote-postgres.md#4-check-the-connection-from-the-app-host) again,
which sends no certificate. Postgres now refuses it with
`connection requires a valid client certificate`.

## 4. Give mem its certificates

The server connects as `mem_app`, and the migration as `mem_migrator`, so each needs its own
certificate.

### Docker Compose

Mount the `mem_app` certificate on the `server` service:

```yaml
  server:
    environment:
      DATABASE_CLIENT_CERT_FILE: /etc/mem/client.crt
      DATABASE_CLIENT_KEY_FILE: /etc/mem/client.key
      # ...the rest of the settings
    volumes:
      - ./database_ca.crt:/etc/mem/database_ca.crt:ro
      - ./mem_app.crt:/etc/mem/client.crt:ro
      - ./mem_app.key:/etc/mem/client.key:ro
```

For the migration, mount the `mem_migrator` certificate over the same paths:

```sh
docker compose run --rm \
  -e DATABASE_USER=mem_migrator -e DATABASE_PASSWORD=YOUR_MIGRATOR_PASSWORD \
  -v "$PWD/mem_migrator.crt:/etc/mem/client.crt:ro" \
  -v "$PWD/mem_migrator.key:/etc/mem/client.key:ro" \
  server node dist/bin/migrate.js
```

### Docker

Add to the `bootstrap-owner` and server commands:

```sh
  -e DATABASE_CLIENT_CERT_FILE=/etc/mem/client.crt \
  -e DATABASE_CLIENT_KEY_FILE=/etc/mem/client.key \
  -v "$PWD/mem_app.crt:/etc/mem/client.crt:ro" \
  -v "$PWD/mem_app.key:/etc/mem/client.key:ro" \
```

Add to the migration command:

```sh
  -e DATABASE_CLIENT_CERT_FILE=/etc/mem/client.crt \
  -e DATABASE_CLIENT_KEY_FILE=/etc/mem/client.key \
  -v "$PWD/mem_migrator.crt:/etc/mem/client.crt:ro" \
  -v "$PWD/mem_migrator.key:/etc/mem/client.key:ro" \
```

## 5. Check it works

Run the migrations and restart the server, then run the base guide's health and `/healthz` checks.
If the server can't connect, `docker logs` shows the error from Postgres.
