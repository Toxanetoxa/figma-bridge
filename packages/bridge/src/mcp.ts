#!/usr/bin/env node
import { createInterface } from "node:readline";
import { VERSION } from "./config.js";
import { bridgeHealth, sendCommand, type CommandPayload } from "./client.js";

interface RpcRequest { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown>; }

const TOOLS = [
  { name: "figma_health", description: "Check whether the local Figma bridge daemon is running and how many commands are queued.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "figma_whoami", description: "Return the open Figma page name/id and current user.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "figma_page_info", description: "List top-level children (id, name, type, position, size) of the current Figma page.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "figma_selection", description: "Return the current Figma selection (ids, names, types).", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "figma_screenshot", description: "Export a Figma node as PNG; returns a local file path (pngPath).", inputSchema: { type: "object", properties: { nodeId: { type: "string", description: "Figma node id, e.g. 1:2" }, scale: { type: "number", description: "Export scale 0.1–4 (default 1)" } }, required: ["nodeId"], additionalProperties: false } },
  { name: "figma_eval", description: "Execute JavaScript inside the open Figma file with full access to the `figma` plugin API. Use with care.", inputSchema: { type: "object", properties: { code: { type: "string", description: "Async JS body; `figma` is in scope" }, timeout: { type: "number", description: "Timeout in ms" } }, required: ["code"], additionalProperties: false } },
  { name: "figma_builtin", description: "Run a plugin builtin command by name with JSON args (whoami, pageInfo, selection, screenshot).", inputSchema: { type: "object", properties: { name: { type: "string" }, args: { type: "object" } }, required: ["name"], additionalProperties: false } },
] as const;

function send(msg: unknown): void { process.stdout.write(`${JSON.stringify(msg)}\n`); }
function ok(id: RpcRequest["id"], result: unknown) { send({ jsonrpc: "2.0", id, result }); }
function fail(id: RpcRequest["id"], code: number, message: string) { send({ jsonrpc: "2.0", id, error: { code, message } }); }

async function callTool(name: string, args: Record<string, unknown>): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  if (name === "figma_health") {
    const health = await bridgeHealth((await import("./config.js")).loadConfig({}));
    return { content: [{ type: "text", text: JSON.stringify(health) }] };
  }
  let payload: CommandPayload;
  if (name === "figma_whoami") payload = { builtin: "whoami" };
  else if (name === "figma_page_info") payload = { builtin: "pageInfo" };
  else if (name === "figma_selection") payload = { builtin: "selection" };
  else if (name === "figma_screenshot") payload = { builtin: "screenshot", args: { nodeId: String(args.nodeId ?? ""), scale: Number(args.scale ?? 1) } };
  else if (name === "figma_eval") payload = { code: String(args.code ?? ""), timeout: args.timeout === undefined ? undefined : Number(args.timeout) };
  else if (name === "figma_builtin") payload = { builtin: String(args.name ?? ""), args: (args.args as Record<string, unknown>) ?? {} };
  else throw new Error(`Unknown tool: ${name}`);
  const response = await sendCommand(payload);
  return { content: [{ type: "text", text: JSON.stringify(response.ok ? response.result ?? null : { ok: false, error: response.error }) }], ...(response.ok ? {} : { isError: true }) };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let req: RpcRequest;
  try { req = JSON.parse(line) as RpcRequest; } catch { return; }
  void (async () => {
    try {
      if (req.method === "initialize") {
        const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "2024-11-05";
        ok(req.id, { protocolVersion: requested, capabilities: { tools: {} }, serverInfo: { name: "figma-bridge", version: VERSION } });
      } else if (req.method === "notifications/initialized" || req.method === "notifications/cancelled") {
        // notification — no response
      } else if (req.method === "ping") {
        ok(req.id, {});
      } else if (req.method === "tools/list") {
        ok(req.id, { tools: TOOLS });
      } else if (req.method === "tools/call") {
        const params = req.params ?? {};
        const name = String(params.name ?? "");
        const args = (params.arguments as Record<string, unknown>) ?? {};
        try { ok(req.id, await callTool(name, args)); }
        catch (e) { ok(req.id, { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true }); }
      } else if (req.id !== undefined) {
        fail(req.id, -32601, `Method not found: ${req.method ?? ""}`);
      }
    } catch (e) {
      if (req.id !== undefined) fail(req.id, -32603, e instanceof Error ? e.message : String(e));
    }
  })();
});
