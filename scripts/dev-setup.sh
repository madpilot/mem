#!/usr/bin/env bash
# Creates the local CA, the Postgres server certificate, role passwords and env files that
# compose.yaml and `pnpm --filter @mem/server migrate` use. Everything goes in .dev/, which git
# ignores. Safe to re-run: existing files are kept.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dev="$root/.dev"
certs="$dev/certs"
secrets="$dev/secrets"
mkdir -p "$certs" "$secrets"
chmod 700 "$dev"

if [[ ! -f "$certs/ca.crt" ]]; then
  openssl req -x509 -newkey rsa:4096 -sha256 -days 825 -nodes \
    -keyout "$certs/ca.key" -out "$certs/ca.crt" -subj "/CN=mem local development CA" 2>/dev/null
fi

if [[ ! -f "$certs/server.crt" ]]; then
  openssl req -newkey rsa:2048 -sha256 -nodes \
    -keyout "$certs/server.key" -out "$certs/server.csr" -subj "/CN=localhost" 2>/dev/null
  openssl x509 -req -sha256 -days 825 -in "$certs/server.csr" \
    -CA "$certs/ca.crt" -CAkey "$certs/ca.key" -CAcreateserial -out "$certs/server.crt" \
    -extfile <(printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\n') 2>/dev/null
  rm "$certs/server.csr"
fi

for name in postgres_password migrator_password app_password; do
  if [[ ! -f "$secrets/$name" ]]; then
    openssl rand -hex 24 > "$secrets/$name"
  fi
done
if [[ ! -f "$secrets/cookie_keys" ]]; then
  openssl rand -hex 32 > "$secrets/cookie_keys"
fi
if [[ ! -f "$secrets/totp_key" ]]; then
  openssl rand -base64 32 > "$secrets/totp_key"
fi
if [[ ! -f "$secrets/jwks.json" ]]; then
  node --input-type=module -e "
    import { generateKeyPairSync, randomUUID } from 'node:crypto';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = { ...privateKey.export({ format: 'jwk' }), kid: randomUUID(), use: 'sig', alg: 'RS256' };
    console.log(JSON.stringify({ keys: [key] }));
  " > "$secrets/jwks.json"
fi
chmod 600 "$certs"/*.key "$secrets"/*

write_env() {
  local file="$dev/$1.env" user="$2" password_file="$3"
  cat > "$file" <<ENV
DATABASE_HOST=localhost
DATABASE_PORT=55432
DATABASE_NAME=mem
DATABASE_USER=$user
DATABASE_PASSWORD_FILE=$password_file
DATABASE_TLS=verify-full
DATABASE_CA_FILE=$certs/ca.crt
ENV
}
write_env migrator mem_migrator "$secrets/migrator_password"
write_env app mem_app "$secrets/app_password"
cat >> "$dev/app.env" <<ENV
MEM_PUBLIC_URL=http://localhost:3000
MEM_HOST=127.0.0.1
MEM_PORT=3000
MEM_COOKIE_KEYS_FILE=$secrets/cookie_keys
MEM_JWKS_FILE=$secrets/jwks.json
MEM_TOTP_KEY_FILE=$secrets/totp_key
ENV

echo "Development certificates and secrets are in $dev"
