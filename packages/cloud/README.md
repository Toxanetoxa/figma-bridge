# Figma Bridge Cloud

> **No Figma Dev Mode required** — users work in the normal Figma editor; no Dev Mode seat or paid Dev Mode subscription is needed. The plugin is imported once via `Plugins → Development → Import plugin from manifest…` (just Figma’s local plugin import menu).

Hosted relay, dashboard and crypto billing for Figma Bridge. Small Node.js server with SQLite (Node's built-in `node:sqlite`) — runs fine on a $5 VPS.

## Features

- Email/password accounts + `fb_live_...` API keys (only SHA-256 hashes stored).
- Plugin cloud mode: `POST /api/plugin/poll` + `POST /api/plugin/result` (same builtins/eval as local bridge).
- Command relay API (`POST /api/commands`, `GET /api/commands/:id`) for agents/scripts.
- BYOK LLM settings: OpenAI-compatible `base_url` + model + API key encrypted (AES-256-GCM) at rest; prompt → generated Figma Plugin API code → plugin executes → result + screenshot.
- Plans & quotas: Free 100 actions/mo, Starter $5 / 3 000, Pro $15 / 15 000.
- Crypto checkout: USDC on Solana to your Phantom wallet via Solana Pay link; invoices verified on-chain via Solana RPC (`getSignaturesForAddress` + `getTransaction`). Sponsorship/donations $3/$5/$10/$25.
- Polished dark landing + dashboard served from `public/`.

## Configure

```bash
cp .env.example .env
# edit .env: CLOUD_SECRET, CLOUD_WALLET_ADDRESS (Phantom/Solana public key), CLOUD_PUBLIC_URL
```

Generate a secret: `openssl rand -hex 32`.

## Run locally

```bash
pnpm --filter @figma-bridge/cloud start
# http://localhost:8787
```

Then build the plugin for local cloud dev:

```bash
pnpm --filter @figma-bridge/plugin build
# manifest devAllowedDomains already includes http://localhost:8787
```

## Deploy (single VPS, Docker)

```bash
cd packages/cloud
cp .env.example .env  # set CLOUD_PUBLIC_URL=https://bridge.yourdomain.com, CLOUD_WALLET_ADDRESS, CLOUD_SECRET
docker compose up -d --build
```

The container listens on `127.0.0.1:8787`; put Caddy/Nginx in front for HTTPS:

```caddyfile
bridge.yourdomain.com {
    reverse_proxy 127.0.0.1:8787
}
```

Then build the plugin with the production domain whitelisted:

```bash
FIGMA_BRIDGE_CLOUD_URL=https://bridge.yourdomain.com pnpm --filter @figma-bridge/plugin build
```

Distribute `packages/plugin/` (manifest.json, code.js, ui.html) or zip it in a GitHub release.

## Manual plan grants

If someone pays manually or via a method not auto-verified:

```bash
node --experimental-sqlite --disable-warning=ExperimentalWarning src/admin.js grant user@example.com starter 30
```

## Telegram notifications

Get notified in Telegram when someone pays a plan, sponsors the project, or sends USDC directly to the wallet.

1. In Telegram open **@BotFather** → `/newbot` → copy the bot token.
2. Start a chat with your new bot and send `/start` — it replies with your **chat id**.
3. Set secrets:
   - `TELEGRAM_BOT_TOKEN=...`
   - `TELEGRAM_CHAT_ID=...`
4. Test: `node --experimental-sqlite --disable-warning=ExperimentalWarning src/admin.js telegram-test`

The server checks invoices on verification **and** polls the Solana wallet every ~45 s for incoming USDC transfers, so direct Phantom payments are reported too. Wallet events are deduplicated in SQLite (`wallet_events`).

## Deploy to Fly.io (Free plan)

Our minimal server fits Fly.io's free monthly allowance (256 MB machine ~$2.19 + 1 GB volume ~$0.15).

```bash
brew install flyctl      # or: curl -L https://fly.io/install.sh | sh
fly auth login
cd packages/cloud
fly volumes create figma_bridge_data --region fra --size 1
fly secrets set CLOUD_SECRET=$(openssl rand -hex 32) TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=...
fly deploy
```

`fly.toml` is preconfigured with the Phantom wallet `3qu9Wh2mifE6wBrKbWQL9ydTWEyDQSp5kwjg28JqmEXG` and app name `figma-bridge-cloud`; change `app`/`CLOUD_PUBLIC_URL` if Fly says the name is taken. Then build the plugin with `FIGMA_BRIDGE_CLOUD_URL=https://<your-app>.fly.dev pnpm --filter @figma-bridge/plugin build` and upload the `packages/plugin` folder in a GitHub release.

## Notes

- `CLOUD_ALLOW_EVAL=0` disables raw code execution (only builtins; AI generation uses eval so it would be disabled too).
- USDC is the default payment asset on Solana mainnet (`CLOUD_USDC_MINT`); users can also send USDC manually to the shown wallet with the invoice memo.
- The cloud plugin polls our domain; Figma manifest `allowedDomains` must include the exact `https://` origin.
- For Figma Community publishing, see `../../docs/figma-community-publishing.md` — use builtins-only lite plugin for review; keep eval for dev/self-hosted builds.
