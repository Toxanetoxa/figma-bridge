#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { VERSION, loadConfig, type BridgeOverrides } from "./config.js";
import { bridgeHealth, sendCommand } from "./client.js";
import { startBridgeServer } from "./server.js";

const HELP = `figma-bridge ${VERSION} — local bridge between CLI/AI agents and Figma Desktop

Usage:
  figma-bridge start                         Run the local bridge daemon (default port 3927)
  figma-bridge health                        Check daemon + queue status
  figma-bridge eval <code|->                 Execute JS in the open Figma file ("-" reads stdin)
  figma-bridge file <path>                   Execute a JS file in Figma
  figma-bridge builtin <name> [jsonArgs]     Run a plugin builtin (whoami, pageInfo, selection, screenshot)
  figma-bridge screenshot <nodeId> [scale]   Export a node as PNG and print the saved path
  figma-bridge --help | --version

Options:
  --host <host>              Bridge host (default 127.0.0.1)
  --port <port>              Bridge port (default 3927)
  --token <token>            Shared token (or FIGMA_BRIDGE_TOKEN)
  --screenshot-dir <dir>     Where screenshots are saved (or FIGMA_BRIDGE_SCREENSHOT_DIR)
  --json                     Print raw JSON response
`;

function parse(argv: string[]) {
  const overrides: BridgeOverrides = {};
  const rest: string[] = [];
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--host") overrides.host = argv[++i];
    else if (arg === "--port") overrides.port = Number(argv[++i]);
    else if (arg === "--token") overrides.token = argv[++i];
    else if (arg === "--screenshot-dir") overrides.screenshotDir = argv[++i];
    else if (arg === "--help" || arg === "-h") rest.unshift("help");
    else if (arg === "--version" || arg === "-v") rest.unshift("version");
    else rest.push(arg);
  }
  return { overrides, rest, json };
}

async function main(): Promise<number> {
  const { overrides, rest, json } = parse(process.argv.slice(2));
  const command = rest[0] ?? "help";
  if (command === "help") { console.log(HELP); return 0; }
  if (command === "version") { console.log(VERSION); return 0; }
  if (command === "start") {
    const running = await startBridgeServer(overrides);
    console.log(`figma-bridge v${VERSION} listening on http://${running.config.host}:${running.port}`);
    console.log(`Open Figma Desktop → Plugins → Development → Figma Bridge${running.config.token ? " and enter your token in the plugin UI" : ""}.`);
    const stop = () => { void running.close().then(() => process.exit(0)); };
    process.on("SIGINT", stop); process.on("SIGTERM", stop);
    return 0;
  }
  const config = loadConfig(overrides);
  if (command === "health") { console.log(JSON.stringify(await bridgeHealth(config), null, 2)); return 0; }
  let payload: { code?: string; builtin?: string; args?: Record<string, unknown> };
  if (command === "eval") {
    const raw = rest[1] === "-" || !rest[1] ? readFileSync(0, "utf8") : rest[1]!;
    payload = { code: raw };
  } else if (command === "file") {
    if (!rest[1]) { console.error("Missing file path"); return 1; }
    payload = { code: readFileSync(rest[1], "utf8") };
  } else if (command === "builtin") {
    if (!rest[1]) { console.error("Missing builtin name"); return 1; }
    let args: Record<string, unknown> = {};
    if (rest[2]) { try { args = JSON.parse(rest[2]) as Record<string, unknown>; } catch { console.error("Builtin args must be valid JSON"); return 1; } }
    payload = { builtin: rest[1]!, args };
  } else if (command === "screenshot") {
    if (!rest[1]) { console.error("Missing nodeId (use 0:1-style Figma node id; run `figma-bridge builtin pageInfo` to list nodes)"); return 1; }
    payload = { builtin: "screenshot", args: { nodeId: rest[1]!, scale: rest[2] ? Number(rest[2]) : 1 } };
  } else { console.error(`Unknown command: ${command}\n`); console.error(HELP); return 1; }
  const response = await sendCommand(payload, overrides);
  if (json) console.log(JSON.stringify(response, null, 2));
  else if (response.ok) console.log(typeof response.result === "string" ? response.result : JSON.stringify(response.result, null, 2));
  else console.error(`Error: ${response.error ?? "unknown error"}`);
  return response.ok ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
