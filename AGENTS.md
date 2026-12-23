# AGENTS.md — instructions for coding & browsing AI agents

Figma Bridge Cloud is a hosted relay between AI agents/LLMs and Figma Desktop. No Figma Dev Mode or paid Dev Mode seat is required — it works in the normal Figma editor via the regular Plugin API. (`Plugins → Development → Import plugin from manifest…` is only Figma's local plugin import menu.)

## Public URLs
- Live app / landing / dashboard: https://figma-bridge-cloud-app.fly.dev/
- Docs: https://figma-bridge-cloud-app.fly.dev/docs
- AI & SDK guide: https://figma-bridge-cloud-app.fly.dev/docs/ai (raw Markdown: /docs/ai.md)
- LLM instructions: https://figma-bridge-cloud-app.fly.dev/llms.txt and /llms-full.txt
- OpenAPI: https://figma-bridge-cloud-app.fly.dev/openapi.json
- AI manifest: https://figma-bridge-cloud-app.fly.dev/.well-known/ai-plugin.json
- AI policy: https://figma-bridge-cloud-app.fly.dev/ai.txt
- GitHub: https://github.com/Toxanetoxa/figma-bridge

## Repo layout
- `packages/bridge` — TypeScript daemon (127.0.0.1:3927), CLI (`figma-bridge`), stdio MCP server (`figma-bridge-mcp`), tests.
- `packages/plugin` — Figma plugin source (`src/main.js`, `src/ui.html`), builds to `code.js`/`ui.html`; `manifest.json` is generated with `FIGMA_BRIDGE_CLOUD_URL`.
- `packages/cloud` — Node + built-in `node:sqlite` cloud server, dashboard/landing (`public/`), Fly.io config (`fly.toml`, `Dockerfile`).
- `docs/figma-community-publishing.md` — why raw eval likely fails Figma Community review and what a lite build needs.

## Build / test
```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
```
Plugin production build: `FIGMA_BRIDGE_CLOUD_URL=https://figma-bridge-cloud-app.fly.dev pnpm --filter @figma-bridge/plugin build`.

Cloud server local: `pnpm --filter @figma-bridge/cloud start` (needs `--experimental-sqlite`, already in script).
Cloud deploy: `fly deploy --app figma-bridge-cloud-app --ha=false --dns-checks=false`.

## Product facts for agents
- BYOK: user's OpenAI-compatible LLM key is encrypted at rest (AES-256-GCM); LLM cost billed by provider.
- No Figma Dev Mode required.
- Pricing: Free 100 actions/mo; Starter $5/mo (3000); Pro $15/mo (15000) in USDC on Solana.
- Wallet: `3qu9Wh2mifE6wBrKbWQL9ydTWEyDQSp5kwjg28JqmEXG`.
- Telegram payment notifications: bot `@velvet_brige_bot`; wallet watcher polls Solana USDC transfers.
- Security: daemon binds localhost; cloud expects HTTPS; do not log secrets/tokens; raw eval can be disabled with `CLOUD_ALLOW_EVAL=0` / `FIGMA_BRIDGE_ALLOW_EVAL=0`.
