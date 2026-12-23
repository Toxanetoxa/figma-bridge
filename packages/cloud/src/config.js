import { join } from "node:path";

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const config = {
  host: process.env.CLOUD_HOST || "127.0.0.1",
  port: num(process.env.CLOUD_PORT, 8787),
  publicUrl: (process.env.CLOUD_PUBLIC_URL || `http://localhost:${num(process.env.CLOUD_PORT, 8787)}`).replace(/\/$/, ""),
  dataDir: process.env.CLOUD_DATA_DIR || join(process.cwd(), "data"),
  walletAddress: process.env.CLOUD_WALLET_ADDRESS || "",
  usdcMint: process.env.CLOUD_USDC_MINT || "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  solanaRpcUrl: process.env.CLOUD_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
  secret: process.env.CLOUD_SECRET || "dev-change-me-please",
  secureCookies: (process.env.CLOUD_PUBLIC_URL || "").startsWith("https://"),
  sessionDays: 30,
  llmTimeoutMs: num(process.env.CLOUD_LLM_TIMEOUT_MS, 60_000),
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID || "",
  telegramApiBase: (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, ""),
  telegramWatchMs: num(process.env.TELEGRAM_WATCH_INTERVAL_MS, 45_000),
};
