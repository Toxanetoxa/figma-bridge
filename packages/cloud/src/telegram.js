import { config } from "./config.js";
import { db } from "./db.js";

async function tg(method, payload) {
  if (!config.telegramToken) return null;
  try {
    const res = await fetch(`${config.telegramApiBase}/bot${config.telegramToken}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    return await res.json();
  } catch (e) {
    console.warn("[telegram] request failed:", e.message);
    return null;
  }
}

export function telegramEnabled() {
  return Boolean(config.telegramToken && config.telegramChatId);
}

export async function sendTelegram(text) {
  if (!telegramEnabled()) return false;
  const result = await tg("sendMessage", { chat_id: config.telegramChatId, text, parse_mode: "HTML", disable_web_page_preview: true });
  return Boolean(result?.ok);
}

export async function notifyPayment({ amountCents, kind, plan, email, signature, source = "invoice" }) {
  if (!telegramEnabled()) return;
  const amount = `$${(amountCents / 100).toFixed(2)} USDC`;
  const what = kind === "donation" ? "🍺 Sponsorship" : `💳 Plan ${plan || ""}`.trim();
  const lines = [
    `<b>New crypto payment — ${amount}</b>`,
    `${what} (${source})`,
    email ? `User: <code>${String(email).replace(/[<>&]/g, "")}</code>` : null,
    signature ? `Tx: <a href="https://solscan.io/tx/${signature}">${signature.slice(0, 12)}…</a>` : null,
    new Date().toISOString(),
  ].filter(Boolean);
  await sendTelegram(lines.join("\n"));
}

/** Store a wallet event once; returns true if it was new (not seen before). */
export function recordWalletEvent(signature, amountCents, notified = false) {
  const existing = db.prepare("SELECT signature FROM wallet_events WHERE signature = ?").get(signature);
  if (existing) return false;
  db.prepare("INSERT INTO wallet_events (signature, amount_cents, created_at, notified_at) VALUES (?, ?, ?, ?)").run(signature, Math.round(amountCents), new Date().toISOString(), notified ? new Date().toISOString() : null);
  return true;
}

/** Polls Telegram getUpdates so the owner can discover their chat id via /start. */
export function startTelegramBot() {
  if (!config.telegramToken) return;
  let offset = 0; let busy = false;
  const loop = async () => {
    if (busy) return;
    busy = true;
    try {
      const data = await tg("getUpdates", { offset, timeout: 0, allowed_updates: ["message"] });
      for (const update of data?.result ?? []) {
        offset = Math.max(offset, update.update_id + 1);
        const msg = update.message;
        if (!msg?.chat?.id) continue;
        const text = String(msg.text || "").trim().toLowerCase();
        if (text.startsWith("/start") || text.startsWith("/chatid")) {
          await tg("sendMessage", {
            chat_id: msg.chat.id,
            text: `Figma Bridge bot connected.\nYour chat id: ${msg.chat.id}\n\nAdd this to the server secrets:\nTELEGRAM_CHAT_ID=${msg.chat.id}`,
          });
        }
      }
    } catch { /* ignore */ }
    finally { busy = false; setTimeout(loop, 5000); }
  };
  setTimeout(loop, 2000);
}
