#!/bin/sh
# Creates the server's keys and the database role passwords in ./secrets. Existing files are kept,
# because replacing a key signs everyone out, and replacing the TOTP key makes the stored
# authenticator secret unreadable.
set -eu

cd "$(dirname "$0")"
# Compose bind-mounts each file with its host owner and mode, and the server runs as uid 1000, so
# the files must be world-readable. The directory is what keeps other users on the host out.
mkdir -p secrets
chmod 700 secrets
umask 022

keep_or_write() {
  if [ ! -f "secrets/$1" ]; then
    "$2" > "secrets/$1"
    echo "Created secrets/$1"
  fi
}

password() { openssl rand -hex 24; }
cookie_keys() { openssl rand -hex 32; }
totp_key() { openssl rand -base64 32; }
jwks() {
  docker run --rm --entrypoint node "ghcr.io/madpilot/mem:${MEM_VERSION:-latest}" --input-type=module -e "
    import { generateKeyPairSync, randomUUID } from 'node:crypto';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = { ...privateKey.export({ format: 'jwk' }), kid: randomUUID(), use: 'sig', alg: 'RS256' };
    console.log(JSON.stringify({ keys: [key] }));
  "
}

keep_or_write app_password password
keep_or_write migrator_password password
keep_or_write cookie_keys cookie_keys
keep_or_write totp_key totp_key
keep_or_write jwks.json jwks

if [ ! -f secrets/database_ca.crt ]; then
  echo "Copy the CA certificate that signed the Postgres server's certificate to secrets/database_ca.crt"
fi
