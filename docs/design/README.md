# Design documents

These documents describe the design of mem, a self-hosted, multi-platform todo list application. The
application has one server and several clients that talk to it through a REST API, which an
OpenAPI document defines.

| Document | Covers |
| --- | --- |
| [Overview](overview.md) | Goals, non-goals, architecture, platforms, delivery phases |
| [Domain](domain.md) | Tasks, categories, priorities, ordering, dates, the Today view, the parser grammar, glossary |
| [Data model](data-model.md) | Postgres schema and ER diagrams |
| [API](api.md) | OpenAPI conventions and the endpoint map |
| [Sync](sync.md) | Offline-first sync protocol and conflict rules |
| [Notifications and alarms](notifications.md) | Alarms, AlarmKit, snooze, location reminders, Focus filters |
| [Clients](clients.md) | iPhone, iPad, Mac, watchOS, widgets, Siri, web, CLI, MCP |
| [Security](security.md) | OAuth, login, tokens, scopes, deployment hardening |
| [Testing and delivery](testing-and-delivery.md) | Test strategy, repository layout, CI, phases |
| [Open questions](open-questions.md) | Decisions still to make, and assumptions made while writing these documents |
