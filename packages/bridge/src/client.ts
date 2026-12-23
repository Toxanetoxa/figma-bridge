import { loadConfig, type BridgeConfig, type BridgeOverrides } from "./config.js";

export interface CommandPayload { code?: string; builtin?: string; args?: Record<string, unknown>; timeout?: number; }
export interface CommandResponse { id?: string; ok: boolean; result?: unknown; error?: string; }

export function baseUrl(config: BridgeConfig): string {
  return `http://${config.host}:${config.port}`;
}

function headers(config: BridgeConfig): Record<string, string> {
  const out: Record<string, string> = { accept: "application/json" };
  if (config.token) out.authorization = `Bearer ${config.token}`;
  return out;
}

export async function bridgeHealth(config: BridgeConfig): Promise<Record<string, unknown>> {
  const res = await fetch(`${baseUrl(config)}/health`, { headers: headers(config) });
  return (await res.json()) as Record<string, unknown>;
}

export async function sendCommand(payload: CommandPayload, overrides: BridgeOverrides = {}): Promise<CommandResponse> {
  const config = loadConfig(overrides);
  const res = await fetch(`${baseUrl(config)}/cmd`, {
    method: "POST",
    headers: { ...headers(config), "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(config.maxTimeoutMs + 30_000),
  });
  return (await res.json()) as CommandResponse;
}
