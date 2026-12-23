import { tmpdir } from "node:os";
import { join } from "node:path";

export const VERSION = "0.1.0";

export interface BridgeConfig {
  host: string;
  port: number;
  token: string;
  screenshotDir: string;
  queueLimit: number;
  timeoutMs: number;
  maxTimeoutMs: number;
  maxCodeBytes: number;
  allowEval: boolean;
}

export type BridgeOverrides = Partial<BridgeConfig>;

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return !["0", "false", "no", "off"].includes(value.toLowerCase());
}

export function loadConfig(overrides: BridgeOverrides = {}): BridgeConfig {
  const env = process.env;
  const base: BridgeConfig = {
    host: env.FIGMA_BRIDGE_HOST || "127.0.0.1",
    port: num(env.FIGMA_BRIDGE_PORT, 3927),
    token: env.FIGMA_BRIDGE_TOKEN || "",
    screenshotDir: env.FIGMA_BRIDGE_SCREENSHOT_DIR || join(tmpdir(), "figma-bridge"),
    queueLimit: num(env.FIGMA_BRIDGE_QUEUE_LIMIT, 100),
    timeoutMs: num(env.FIGMA_BRIDGE_TIMEOUT_MS, 240_000),
    maxTimeoutMs: num(env.FIGMA_BRIDGE_MAX_TIMEOUT_MS, 600_000),
    maxCodeBytes: num(env.FIGMA_BRIDGE_MAX_CODE_BYTES, 200_000),
    allowEval: bool(env.FIGMA_BRIDGE_ALLOW_EVAL, true),
  };
  return { ...base, ...overrides };
}
