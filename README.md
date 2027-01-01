# mem

A self-hosted, multi-platform todo list. One server, a REST API defined by an OpenAPI document, and
clients for iPhone, Apple Watch, CarPlay, the web, macOS and Linux desktops, the terminal and MCP.

The design lives in [`docs/design/`](docs/design/README.md). To run your own, see
[Installing mem](docs/install/README.md).

## Development

You need Node 26 and pnpm 11. With [fnm](https://github.com/Schniz/fnm), `fnm use` picks up the
version from `.node-version`.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm format
```

### Database

The server needs Postgres 18. For local development, `compose.yaml` runs it with TLS required, as
in production:

```sh
./scripts/dev-setup.sh          # local CA, server certificate, passwords and env files, in .dev/
docker compose up -d --wait
pnpm --filter @mem/server migrate
```

To run the server locally, create the owner account once, then start it on http://localhost:3000:

```sh
pnpm --filter @mem/server bootstrap-owner
pnpm --filter @mem/server start
```

To work on the web app with hot reloading, start the server with `MEM_PUBLIC_URL` set to Vite's
origin, then start Vite, which passes API and sign-in requests through to the server:

```sh
MEM_PUBLIC_URL=http://localhost:5173 pnpm --filter @mem/server start
pnpm --filter @mem/web dev
```

The server checks each request's origin against `MEM_PUBLIC_URL`, so the browser must see one
origin for both. Then open http://localhost:5173.

The server tests start their own throwaway Postgres with Testcontainers, so they only need Docker
running.

Work is tracked in [GitHub issues](https://github.com/madpilot/mem/issues).
