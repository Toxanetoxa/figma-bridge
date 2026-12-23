import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { VERSION, loadConfig, type BridgeConfig, type BridgeOverrides } from "./config.js";

export interface BridgeCommand { id: string; code?: string | null; builtin?: string | null; args?: Record<string, unknown>; }
export interface BridgeResult { id: string; ok: boolean; result?: unknown; error?: string; }
export interface RunningBridge { server: Server; config: BridgeConfig; port: number; close: () => Promise<void>; }

const BODY_LIMIT = 5 * 1024 * 1024;

function cors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Bridge-Token");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  cors(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function authorized(req: IncomingMessage, url: URL, config: BridgeConfig): boolean {
  if (!config.token) return true;
  const auth = req.headers.authorization ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const header = req.headers["x-bridge-token"];
  const candidates = [bearer, Array.isArray(header) ? header[0] : header ?? "", url.searchParams.get("token") ?? ""];
  return candidates.some((value) => value.length > 0 && sameSecret(value, config.token));
}

export function createBridgeServer(config: BridgeConfig): Server {
  const queue: BridgeCommand[] = [];
  const pending = new Map<string, { resolve: (msg: BridgeResult) => void; timer: NodeJS.Timeout }>();
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    void (async () => {
      cors(res);
      if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/health") {
        sendJson(res, 200, { ok: true, service: "figma-bridge", version: VERSION, queued: queue.length, waiting: pending.size, uptime: Math.round((Date.now() - startedAt) / 1000), evalEnabled: config.allowEval });
        return;
      }
      if (!authorized(req, url, config)) { sendJson(res, 401, { ok: false, error: "Unauthorized: missing or invalid bridge token" }); return; }
      if (url.pathname === "/poll" && req.method === "GET") {
        sendJson(res, 200, queue.shift() ?? {});
        return;
      }
      if (req.method !== "POST") { sendJson(res, 404, { ok: false, error: "Not found" }); return; }
      let body = "";
      try { body = await readBody(req); } catch (e) { sendJson(res, 413, { ok: false, error: (e as Error).message }); return; }
      let parsed: Record<string, unknown>;
      try { parsed = JSON.parse(body || "{}") as Record<string, unknown>; } catch { sendJson(res, 400, { ok: false, error: "Invalid JSON" }); return; }
      if (url.pathname === "/result") {
        const msg = parsed as unknown as BridgeResult;
        const entry = pending.get(msg?.id);
        if (!entry) { sendJson(res, 404, { ok: false, error: "Unknown command id" }); return; }
        pending.delete(msg.id); clearTimeout(entry.timer); entry.resolve(msg);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === "/cmd") {
        const code = typeof parsed.code === "string" ? parsed.code : null;
        const builtin = typeof parsed.builtin === "string" ? parsed.builtin : null;
        if (!code && !builtin) { sendJson(res, 400, { ok: false, error: "Provide either `code` or `builtin`" }); return; }
        if (code && !config.allowEval) { sendJson(res, 403, { ok: false, error: "Eval is disabled on the bridge (set FIGMA_BRIDGE_ALLOW_EVAL=1)" }); return; }
        if (code && Buffer.byteLength(code, "utf8") > config.maxCodeBytes) { sendJson(res, 413, { ok: false, error: `Code exceeds ${config.maxCodeBytes} bytes` }); return; }
        if (builtin && !/^[a-zA-Z][\w.-]*$/.test(builtin)) { sendJson(res, 400, { ok: false, error: "Invalid builtin name" }); return; }
        if (queue.length >= config.queueLimit) { sendJson(res, 429, { ok: false, error: "Bridge queue is full; wait for running commands to finish" }); return; }
        const id = randomBytes(4).toString("hex");
        const requested = Number(parsed.timeout);
        const timeout = Math.min(Number.isFinite(requested) && requested > 0 ? requested : config.timeoutMs, config.maxTimeoutMs);
        const args = parsed.args && typeof parsed.args === "object" && !Array.isArray(parsed.args) ? (parsed.args as Record<string, unknown>) : {};
        queue.push({ id, code, builtin, args });
        const response = await new Promise<BridgeResult>((resolve) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            resolve({ id, ok: false, error: "TIMEOUT waiting for Figma plugin. Open the file in Figma Desktop, run Plugins → Development → Figma Bridge, and keep the plugin window open." });
          }, timeout);
          pending.set(id, { resolve, timer });
        });
        if (response.ok && response.result && typeof response.result === "object") {
          const result = response.result as Record<string, unknown>;
          if (typeof result.pngBase64 === "string") {
            try {
              await mkdir(config.screenshotDir, { recursive: true });
              const file = join(config.screenshotDir, `figma-${id}.png`);
              await writeFile(file, Buffer.from(result.pngBase64, "base64"));
              delete result.pngBase64;
              result.pngPath = file;
            } catch (e) { response.ok = false; response.error = `Screenshot save failed: ${(e as Error).message}`; }
          }
        }
        sendJson(res, 200, response);
        return;
      }
      sendJson(res, 404, { ok: false, error: "Not found" });
    })().catch((e) => { if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(e) }); });
  });
  return server;
}

export async function startBridgeServer(overrides: BridgeOverrides = {}): Promise<RunningBridge> {
  const config = loadConfig(overrides);
  const server = createBridgeServer(config);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => resolve());
  });
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : config.port;
  return {
    server, config, port,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
