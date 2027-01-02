# A database on another host

The base guides run Postgres in a container next to mem, with no TLS, because the connection
never leaves the host. This guide moves the database to its own host, and secures the connection
with TLS.

Start from a working [Docker Compose](docker-compose.md) or [Docker](docker.md) install. You need
Postgres 18 on the database host. The examples use these names:

- `db.example.com`: the database host's name, as the app host reaches it.
- `203.0.113.10`: the app host's address, as the database host sees it.

## TLS modes

`DATABASE_TLS` sets how the server connects:

- `verify-full`: TLS, with the database's certificate checked against a CA you give the server,
  and against the host name. Use this whenever the connection crosses a network you don't control.
  The rest of this guide sets it up.
- `require`: TLS, without checking the certificate. Traffic is encrypted, but anyone who can
  intercept it can pretend to be the database and collect the password.
- `disable` (default): no TLS. Passwords and data cross the network in plain text, so use it only
  on a network you trust, such as a VPN between the hosts.

With `require` or `disable`, skip [Give Postgres a certificate](#1-give-postgres-a-certificate),
and leave out `DATABASE_CA_FILE` and the CA mount. With `disable`, use `host` in place of
`hostssl` in `pg_hba.conf`, and `sslmode=disable` in the checks.

## 1. Give Postgres a certificate

The certificate's name must match the host name the app host connects to. If you don't have one,
make a private CA and sign one. In bash, on a machine you trust:

```sh
# The CA. Keep ca.key offline once you've signed what you need.
openssl req -x509 -newkey rsa:4096 -sha256 -days 3650 -nodes \
  -keyout ca.key -out ca.crt -subj "/CN=mem database CA"

# The database's certificate.
openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout server.key -out server.csr -subj "/CN=db.example.com"
openssl x509 -req -sha256 -days 825 -in server.csr \
  -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt \
  -extfile <(printf 'subjectAltName=DNS:db.example.com\n')
```

On the database host, install the certificate and key. Postgres refuses a key that other users can
read:

```sh
sudo install -d -o postgres -g postgres -m 700 /etc/postgresql/ssl
sudo install -o postgres -g postgres -m 644 server.crt /etc/postgresql/ssl/
sudo install -o postgres -g postgres -m 600 server.key /etc/postgresql/ssl/
```

Copy `ca.crt` to the app host, as `database_ca.crt` next to your `compose.yaml`, or in the
directory you run `docker` from.

## 2. Configure Postgres

In `postgresql.conf`, listen on the network and turn on TLS. To find it, run
`sudo -u postgres psql -c 'SHOW config_file;'`:

```
listen_addresses = '*'
ssl = on
ssl_cert_file = '/etc/postgresql/ssl/server.crt'
ssl_key_file = '/etc/postgresql/ssl/server.key'
```

In `pg_hba.conf` (`SHOW hba_file;`), accept the two roles only from the app host, and only over
TLS:

```
hostssl  mem  mem_migrator,mem_app  203.0.113.10/32  scram-sha-256
```

Restart Postgres, since `listen_addresses` changed:

```sh
sudo systemctl restart postgresql
```

## 3. Create the database and roles

Open `psql` as the superuser, and create the database:

```sh
sudo -u postgres psql
```

```sql
CREATE DATABASE mem;
\connect mem
```

Then run the SQL and `\password` commands from the base guide's
[Create the database roles](docker-compose.md#4-create-the-database-roles) step.

Back up with nightly, encrypted `pg_dump`s run from the database host.

## 4. Check the connection from the app host

Check the database's certificate chains to your CA and matches its name:

```sh
openssl s_client -starttls postgres -connect db.example.com:5432 \
  -CAfile database_ca.crt -verify_hostname db.example.com -brief </dev/null
```

The output includes `Verification: OK`.

Then connect as `mem_app`, with the same checks the server makes. This uses `psql` from the
Postgres image, and prompts for `YOUR_APP_PASSWORD`:

```sh
docker run --rm -it -v "$PWD/database_ca.crt:/certs/ca.crt:ro" postgres:18-alpine psql \
  "host=db.example.com dbname=mem user=mem_app sslmode=verify-full sslrootcert=/certs/ca.crt" \
  -c 'SELECT current_user, ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid();'
```

```
 current_user | ssl | version
--------------+-----+---------
 mem_app      | t   | TLSv1.3
(1 row)
```

Run it again with `user=mem_migrator`, and `YOUR_MIGRATOR_PASSWORD`. If a connection fails:

- `no pg_hba.conf entry`: the `pg_hba.conf` line doesn't match the app host's address, the role
  or the database, or the connection isn't using TLS.
- `password authentication failed`: the password set with `\password` is different.
- `server certificate ... does not match host name`: the certificate's name isn't
  `db.example.com`.

## 5. Point mem at it

### Docker Compose

Remove the `postgres` service, the `postgres` volume, and `depends_on` from `server`. Then change
the `server` settings, and mount the CA:

```yaml
  server:
    environment:
      DATABASE_HOST: db.example.com
      DATABASE_TLS: verify-full
      DATABASE_CA_FILE: /etc/mem/database_ca.crt
      # ...the rest of the settings
    volumes:
      - ./database_ca.crt:/etc/mem/database_ca.crt:ro
```

The migration command runs from the `server` service, so it picks these up too.

### Docker

In the migration, `bootstrap-owner` and server commands, replace `-e DATABASE_HOST=mem-postgres`
with:

```sh
  -e DATABASE_HOST=db.example.com \
  -e DATABASE_TLS=verify-full \
  -e DATABASE_CA_FILE=/etc/mem/database_ca.crt \
  -v "$PWD/database_ca.crt:/etc/mem/database_ca.crt:ro" \
```

Leave out `--network mem`, since there's no Postgres container to reach. With nginx-proxy, use
`--network proxy` on the server in place of `docker network connect`.

## 6. Check it works

Run the migrations, create your account if this is a new database, and start the server as in the base
guide. Then check `mem_app` can see the tables but can't change the schema:

```sh
docker run --rm -it -v "$PWD/database_ca.crt:/certs/ca.crt:ro" postgres:18-alpine psql \
  "host=db.example.com dbname=mem user=mem_app sslmode=verify-full sslrootcert=/certs/ca.crt" \
  -c '\dt' -c 'CREATE TABLE should_fail (id int);'
```

It lists the tables in the `mem` schema, owned by `mem_migrator`, then fails with
`permission denied for schema mem`.

Finish with the base guide's health and `/healthz` checks.

## Next

- [Mutual TLS with Postgres](postgres-mtls.md)
