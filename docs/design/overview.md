# Overview

## Goals

- Capture a task in one line of natural text from any device, including the Watch and Siri.
- Show one consistent Today list on every surface: apps, widget, complication, CLI and MCP.
- Fire alarms reliably on the iPhone, including priority alarms that break through silent mode
  and Focus, without a network connection.
- Expose the whole system through one REST API that an OpenAPI document defines, so every client
  is generated from the same contract.
- Run safely on the public internet on hardware you control.

## Non-goals

- More than one user. The schema carries `user_id` on every row so that multi-user support stays
  possible, but there is no sign-up, sharing or collaboration.
- Recurring tasks. The `tasks.recurrence_rule` and `tasks.recurrence_basis` columns are reserved
  so that adding them later is not a breaking API change. See [Domain](domain.md#recurrence-reserved).
- Tags or labels. A task belongs to exactly one category.
- Web Push. The web app is for viewing and editing only.
- Offline support on the web or CLI clients.

## Architecture

```mermaid
flowchart LR
  subgraph Apple["Apple devices (offline-first)"]
    iOS["iPhone, iPad and Mac apps"]
    Widget["Widget"]
    Intents["Siri / App Intents"]
    Watch["watchOS app + complications"]
    Store[("App Group store")]
    iOS --- Store
    Widget --- Store
    Intents --- Store
    Watch --- WStore[("Watch store")]
  end

  subgraph Online["Online-only clients"]
    Web["Web app (React)"]
    CLI["CLI"]
    MCPClient["MCP clients"]
  end

  subgraph Host["App host (Docker)"]
    Proxy["nginx-proxy (TLS)"]
    Server["Server: REST /v1, BFF, OAuth, /mcp"]
    Proxy --> Server
  end

  DB[("Postgres (separate host)")]
  APNs["APNs"]

  iOS -->|"/v1/changes"| Proxy
  Watch -->|"/v1/changes"| Proxy
  Watch -.->|"WatchConnectivity fallback"| iOS
  Web -->|"session cookie"| Proxy
  CLI --> Proxy
  MCPClient -->|"/mcp"| Proxy
  Server -->|"TLS verify-full"| DB
  Server -->|"silent push"| APNs
  APNs -.-> iOS
  APNs -.-> Watch
```

The server is the source of truth. Apple clients keep a full local copy and sync through a change
feed, because the widget, complication, Siri, alarms and geofences all run on-device, often with
no network. The other clients are online-only and call the API directly.

## Technology choices

| Area | Choice | Rejected alternative and why |
| --- | --- | --- |
| Server language | TypeScript on Node | — Shares generated types with web, CLI and MCP. |
| Database | Postgres on a separate host | SQLite: simpler, but you already run Postgres. |
| Query layer | Kysely | An ORM: hides SQL the sync engine needs to control. |
| API contract | Spec-first OpenAPI | Code-first: the spec drifts towards whatever the server happens to do. |
| Apple clients | Native SwiftUI, iOS 26, macOS 26 and watchOS 26 | React Native or Flutter: widgets, complications, App Intents, Focus filters, geofencing and AlarmKit all need native code anyway. |
| Desktop | Native SwiftUI on macOS, sharing its UI with iOS through `MemUI` | Electron wrapping the web app: online-only, and a third UI to keep up. Mac Catalyst: an iPad app on the Mac. |
| Web | React SPA behind a backend-for-frontend (BFF) | Tokens in the browser: exposed to XSS. |
| Auth | Built-in OAuth 2.1 authorization server (`oidc-provider`) | External IdP: another service to run and integrate, for one user. |
| Parser | One TypeScript implementation | A Swift port: two parsers drift. |
| Runtime | Node 26, pinned in `.node-version` | — Current Active LTS. |
| HTTP framework | Fastify with `fastify-openapi-glue` | Hono: lighter, but weaker spec-first tooling. Routes and validation come straight from `openapi.yaml`. |
| TypeScript client | `openapi-typescript` and `openapi-fetch` | Full code generation (orval, openapi-generator): far more generated code to review. |
| Tests | Vitest, Fishery, `@faker-js/faker`, Testcontainers | Jest: needs a transform for native ESM TypeScript. |
| Lint and format | ESLint with strict `typescript-eslint`, and Prettier | Biome: faster, but can't enforce all the TypeScript conventions. |
| Local database | Compose with a local CA and TLS on | Plain TCP locally: leaves the `verify-full` path untested until deployment. |

## Platforms

| Platform | Client | Offline | Alarms |
| --- | --- | --- | --- |
| iPhone | SwiftUI app, widgets, App Intents | Yes | Local notifications and AlarmKit |
| CarPlay | The iPhone's small Today widget, on the CarPlay widget screen | Yes | Through the iPhone |
| Apple Watch | SwiftUI app, complications | Yes | Mirrors iPhone notifications |
| iPad | The iPhone app, with the split layout when wide | Yes | Local notifications |
| Mac | SwiftUI app, widgets | Yes | Local notifications |
| Linux | The web app | No | None |
| Browser | React SPA | No | None |
| Terminal | CLI | No | None |
| AI assistants | Remote MCP server | No | None |

## Delivery phases

1. OpenAPI document, server, parser and CLI. The CLI is the cheapest way to exercise the API.
2. iOS app with sync, notifications and the widget.
3. Watch app and complications, Siri, Focus filters, location reminders and AlarmKit.
4. Mac and iPad apps, then the web app.
5. MCP server.
