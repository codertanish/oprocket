<img src="assets/icon.svg" width="64" height="64" alt="">

# OPRocket

A modern desktop model-rocketry design & simulation app. **The physics is OpenRocket's own** — the app wraps the unmodified
OpenRocket core (release-24.12) as a sidecar engine and puts a new UI and an MCP server in front of it.

| dir | what |
|---|---|
| `vendor/openrocket` | OpenRocket source @ `release-24.12` (GPLv3), built by `scripts/build-engine` (git-ignored, re-fetch with the script) |
| `engine/` | Java sidecar: JSON-RPC bridge over the real OpenRocket core — see `docs/PROTOCOL.md` |
| `packages/engine-client` | Node client for the sidecar (shared by app, MCP server, tests) |
| `app/` | Electron desktop app (new UI) |
| `mcp/` | MCP server so AI agents can design/simulate rockets |
| `verification/` | accuracy test-suite against OpenRocket reference results |
| `examples/` | OpenRocket's example designs (`.ork`) |

License: GPL-3.0 (derived from OpenRocket). Created in [T3 Code](https://t3.codes).
