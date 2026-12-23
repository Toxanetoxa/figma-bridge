# Changelog

## 0.1.0 — 2026-12-23

- Initial open-source release.
- Local HTTP daemon with `/health`, `/cmd`, `/poll`, `/result`.
- Optional token auth, queue and code-size limits, command timeouts.
- CLI: `start`, `health`, `eval`, `file`, `builtin`, `screenshot`.
- Stdio MCP adapter with Figma tools.
- Figma plugin with builtins `whoami`, `pageInfo`, `selection`, `screenshot`.
- Screenshot saving to configurable directory.

## 0.2.0 — 2026-12-23

- Added `packages/cloud`: hosted relay, dashboard, BYOK LLM generation, plans/quotas, Solana USDC checkout + sponsorship.
- Plugin: local/cloud mode switcher, cloud API key auth, build-time cloud domain manifest whitelist.
