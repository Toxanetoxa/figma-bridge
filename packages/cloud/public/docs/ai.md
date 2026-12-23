# Using Figma Bridge with AI agents & SDKs

[source](https://figma-bridge-cloud-app.fly.dev/docs/ai)

Figma Bridge Cloud lets an LLM or AI agent execute real Figma Plugin API code inside a Figma Desktop file. You bring your own OpenAI-compatible model key (**BYOK**); we provide the hosted relay, API keys, screenshots and billing.

> **No Figma Dev Mode required.** Works in the normal Figma editor with the standard plugin API. `Plugins → Development → Import plugin from manifest…` is only Figma’s local plugin import menu, not Dev Mode.

There is no mandatory SDK: use the REST API, the local MCP adapter, or the dashboard. Snippets below show all three languages/ways.

## Before you start

1. Create an account and API key (`fb_live_...`) at https://figma-bridge-cloud-app.fly.dev/.
2. Install the Figma plugin: https://github.com/Toxanetoxa/figma-bridge/releases/download/v0.3.0/figma-bridge-plugin.zip
3. In Figma Desktop: **Plugins → Development → Import plugin from manifest…**, choose `manifest.json`, open **Figma Bridge**, select **Cloud**, paste your API key.
4. In the dashboard add your LLM config: Base URL (e.g. `https://api.openai.com/v1`), model, API key.
5. Keep the plugin window open while commands run.

## Option A — Dashboard / OpenAI-compatible LLM

Set any OpenAI-compatible endpoint in the dashboard, then prompt in **Generate in Figma**. The server calls `${baseUrl}/chat/completions` with your key, extracts generated Figma Plugin API JavaScript, queues it for the plugin and returns the result + screenshot.

Environment variables for the cloud server (operator only):
- `CLOUD_SECRET` — random string for sessions/encryption.
- `CLOUD_WALLET_ADDRESS` — Phantom/Solana wallet for USDC.
- `TELEGRAM_BOT_TOKEN` — optional payment notifications.
- `CLOUD_ALLOW_EVAL=0` — disable raw code execution (builtins only).

## Option B — MCP adapter (local / self-hosted)

`packages/bridge/dist/mcp.js` is a stdio MCP server with tools:

`figma_health`, `figma_whoami`, `figma_page_info`, `figma_selection`, `figma_screenshot`, `figma_eval`, `figma_builtin`.

```json
{
  "mcpServers": {
    "figma-bridge": {
      "command": "node",
      "args": ["/absolute/path/to/figma-bridge/packages/bridge/dist/mcp.js"],
      "env": { "FIGMA_BRIDGE_PORT": "3927" }
    }
  }
}
```

Local mode requires `figma-bridge start` and the plugin in **Local** mode (default port `3927`).

## Option C — REST API

Base URL: `https://figma-bridge-cloud-app.fly.dev`

### Python (requests)

```python
import requests, time

BASE = "https://figma-bridge-cloud-app.fly.dev"
headers = {"Authorization": "Bearer fb_live_YOUR_KEY", "Content-Type": "application/json"}

# Builtin
r = requests.post(f"{BASE}/api/commands", headers=headers, json={"builtin": "whoami"}, timeout=30)
cmd_id = r.json()["command"]["id"]

# Or raw Figma plugin API code
r = requests.post(f"{BASE}/api/commands", headers=headers, json={
    "code": """
      const frame = figma.createFrame();
      frame.name = "Hello from Python";
      frame.resize(420, 200);
      figma.currentPage.appendChild(frame);
      return { id: frame.id };
    """
}, timeout=30)
cmd_id = r.json()["command"]["id"]

# Poll result (plugin polls the server; keep Figma Bridge window open)
for _ in range(60):
    res = requests.get(f"{BASE}/api/commands/{cmd_id}", headers=headers, timeout=30).json()["command"]
    if res["status"] in ("done", "error"):
        print(res); break
    time.sleep(1)
```

### TypeScript / JavaScript (fetch)

```ts
const BASE = "https://figma-bridge-cloud-app.fly.dev";
const headers = { Authorization: "Bearer fb_live_YOUR_KEY", "Content-Type": "application/json" };

async function runFigmaCommand(payload: { builtin?: string; code?: string; args?: object }) {
  const queued = await fetch(`${BASE}/api/commands`, {
    method: "POST", headers, body: JSON.stringify(payload),
  }).then((r) => r.json());
  const id = queued.command.id;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const { command } = await fetch(`${BASE}/api/commands/${id}`, { headers }).then((r) => r.json());
    if (command.status === "done" || command.status === "error") return command;
  }
  throw new Error("timeout waiting for Figma plugin");
}

console.log(await runFigmaCommand({ builtin: "screenshot", args: { nodeId: "0:1", scale: 1 } }));
```

### curl

```bash
curl -s -X POST https://figma-bridge-cloud-app.fly.dev/api/commands \
  -H "Authorization: Bearer fb_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"builtin":"whoami"}'
```

### Agent session auth (browser/dashboard flow)

```python
import requests
s = requests.Session()
s.post(f"{BASE}/api/auth/login", json={"email": "you@example.com", "password": "password"}, timeout=30)
s.put(f"{BASE}/api/llm", json={"baseUrl": "https://api.openai.com/v1", "model": "gpt-4o-mini", "apiKey": "sk-..."}, timeout=30)
gen = s.post(f"{BASE}/api/ai/generate", json={"prompt": "Create a dark pricing section with 3 cards"}, timeout=90).json()
print(gen)  # {"commandId": "...", "code": "..."}
```

## Prompt template for an AI agent

```text
You are helping a user automate Figma through Figma Bridge Cloud (no Figma Dev Mode required).
API base: https://figma-bridge-cloud-app.fly.dev
Auth: Authorization: Bearer fb_live_...
Important: the user's Figma Desktop plugin must be open in Cloud mode with this API key.
To act in Figma: POST /api/commands with {"code": "<async JS body using the figma global>"} (or {"builtin":"whoami"}).
Then poll GET /api/commands/:id until status is done/error. Return result and screenshotUrl.
Rules: do not call fetch from generated code; create real frames/text/auto-layout; keep edits reversible; explain what you changed.
```

## Builtins

| Builtin | Args | Result |
| --- | --- | --- |
| `whoami` | — | Page, id, user, selection |
| `pageInfo` | — | Top-level children (id, name, type, x, y, w, h) |
| `selection` | — | Selected node ids/names/types |
| `screenshot` | `{ nodeId, scale }` | Saved PNG, `pngUrl` / `pngPath` |

## Errors & limits

- `401` — invalid API key or missing session cookie.
- `402` — monthly action quota reached (Free 100 / Starter 3,000 / Pro 15,000).
- `403` — eval disabled by operator.
- `404` — unknown command id / not owned by you.
- `502` — upstream LLM error or Solana RPC failure.
- Commands time out if the Figma plugin is closed; keep it open in Cloud mode.

## Pricing & payment

Free: 100 actions/month · Starter: $5/month (3,000) · Pro: $15/month (15,000). Paid in **USDC on Solana** to Phantom wallet `3qu9Wh2mifE6wBrKbWQL9ydTWEyDQSp5kwjg28JqmEXG`; verify via dashboard → invoice → “I’ve paid — verify”. Sponsorship $3/$5/$10/$25 USDC.

## Machine-readable links

- OpenAPI: https://figma-bridge-cloud-app.fly.dev/openapi.json
- llms.txt: https://figma-bridge-cloud-app.fly.dev/llms.txt
- llms-full.txt: https://figma-bridge-cloud-app.fly.dev/llms-full.txt
- AI manifest: https://figma-bridge-cloud-app.fly.dev/.well-known/ai-plugin.json
- GitHub / AGENTS.md: https://github.com/Toxanetoxa/figma-bridge

> Not affiliated with Figma, Inc. Figma is a trademark of Figma, Inc.
