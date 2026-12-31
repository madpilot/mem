# mem

A self-hosted, multi-platform todo list. One server, a REST API defined by an OpenAPI document, and
clients for iPhone, Apple Watch, CarPlay, the web, macOS and Linux desktops, the terminal and MCP.

The design lives in [`docs/design/`](docs/design/README.md).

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

Work is tracked in [GitHub issues](https://github.com/madpilot/mem/issues).
