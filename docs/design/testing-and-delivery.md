# Testing and delivery

## Repository layout

```text
.
├── packages/
│   ├── api-spec/     # openapi.yaml, the contract
│   ├── client-ts/    # generated TypeScript client
│   ├── parser/       # the one parser, plus the fixture corpus
│   ├── server/       # REST API, BFF, OAuth, MCP endpoint, migrations
│   ├── cli/
│   ├── web/          # React SPA
│   └── mcp/          # MCP tool definitions, mounted by the server
├── apple/
│   ├── Mem.xcodeproj
│   └── MemKit/       # Swift package: MemKit (model, store, sync, parser bridge) and MemUI (shared SwiftUI)
└── docs/design/
```

The repository is a pnpm workspace. The Apple code lives in the same repository so that a change to
the OpenAPI document and the code it affects land in one pull request.

## Tests

| Layer | What it proves | How |
| --- | --- | --- |
| Parser fixtures | TypeScript and Swift produce the same drafts | A fixture file of `{ input, now, tz, categories } → expected draft` cases. The TypeScript tests run it directly. The Swift tests run it through the JavaScriptCore bridge. |
| Contract | The server keeps to the OpenAPI document | Every response in the server test suite is validated against the document. |
| Sync convergence | Clients converge whatever the order of events | Several fake clients make randomised concurrent edits, go offline and reconnect, and push in random orders. Every store must end up identical to the server. |
| Integration | Queries, constraints and migrations work for real | Tests run against Postgres in Docker. The database isn't mocked. |
| Security | Auth rules hold | Tests for scope enforcement on every endpoint, refresh-token reuse revoking the grant, lockout and rate limits, rejection of unknown fields, and WebSocket upgrades rejected for a foreign `Origin`, an expired token and a revoked grant. |
| Realtime stream | Clients hear about every committed write, and nothing else | Integration tests: a write in a committed transaction reaches every socket for that user; a rolled-back write reaches none; another user's sockets receive nothing; sockets close when the token expires. |
| Apple unit tests | Today ordering, Focus filtering, alarm scheduling and the 20-region selection | XCTest or Swift Testing against `MemKit`, with fake clocks and fake location input. |

Today ordering has a single fixture set too. The server, the TypeScript client helpers and
`MemKit` must all sort it the same way.

## CI

GitHub Actions runs on every pull request:

1. `pnpm install --frozen-lockfile`
2. Generate the clients from the OpenAPI document and fail if the generated code differs from what
   is committed.
3. Typecheck, lint and test every package.
4. `pnpm audit`.
5. Build and test `MemKit` on a macOS runner.

On `main`, it also builds and publishes the Docker image.

## Phases

| Phase | Ships | Done when |
| --- | --- | --- |
| 1 | OpenAPI document, server, parser, CLI | You can sign in from the CLI over the internet, and add, list, complete and snooze tasks. |
| 2 | iOS app, sync, local notifications, widget | The iPhone works fully offline and converges with the CLI. |
| 3 | Watch app and complications, Siri, focus profiles and Focus filters, location alarms, AlarmKit, the small widget on CarPlay | A priority alarm sounds with the iPhone on silent and in a Focus, and the small Today widget shows on CarPlay with the active focus profile applied. |
| 4 | Mac and iPad apps | The Mac and a wide iPad show the split layout, tasks can be added, edited and completed from the keyboard, and alarms fire on the Mac. |
| 4b | Web app | The web app works in any browser, including on Linux. |
| 5 | MCP | claude.ai connects through dynamic client registration, with read-only access by default. |
