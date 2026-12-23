import { config } from "./config.js";
import { db } from "./db.js";
import { notifyPayment, recordWalletEvent } from "./telegram.js";

async function rpc(method, params) {
  const res = await fetch(config.solanaRpcUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json(); if (data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

function walletUsdcReceived(tx) {
  if (!tx || tx.meta?.err) return 0;
  const pre = new Map();
  for (const b of tx.meta?.preTokenBalances ?? []) {
    if (b.mint === config.usdcMint && b.owner === config.walletAddress) pre.set(b.accountIndex, b.uiTokenAmount?.uiAmount ?? 0);
  }
  let received = 0;
  for (const b of tx.meta?.postTokenBalances ?? []) {
    if (b.mint !== config.usdcMint || b.owner !== config.walletAddress) continue;
    received += (b.uiTokenAmount?.uiAmount ?? 0) - (pre.get(b.accountIndex) ?? 0);
  }
  return received;
}

export async function pollWalletOnce({ baseline = false } = {}) {
  if (!config.walletAddress) return;
  const signatures = await rpc("getSignaturesForAddress", [config.walletAddress, { limit: 20 }]);
  const list = Array.isArray(signatures) ? signatures : [];
  for (const entry of [...list].reverse()) {
    if (!entry?.signature) continue;
    if (db.prepare("SELECT 1 FROM wallet_events WHERE signature = ?").get(entry.signature)) continue;
    let received = 0;
    if (!entry.err) {
      const tx = await rpc("getTransaction", [entry.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
      received = walletUsdcReceived(tx);
    }
    const cents = Math.round(received * 100);
    if (baseline) { recordWalletEvent(entry.signature, cents, true); continue; }
    recordWalletEvent(entry.signature, cents, cents > 0);
    if (cents > 0) {
      await notifyPayment({ amountCents: cents, kind: "wallet", plan: null, email: null, signature: entry.signature, source: "direct wallet transfer" });
    }
  }
}

export function startWalletWatcher() {
  if (!config.walletAddress) return;
  let running = false;
  const tick = async (baseline = false) => {
    if (running) return; running = true;
    try { await pollWalletOnce({ baseline }); } catch (e) { console.warn("[wallet-watch]", e.message); }
    finally { running = false; }
  };
  const isFirst = db.prepare("SELECT COUNT(*) AS c FROM wallet_events").get().c === 0;
  setTimeout(() => { void tick(isFirst); }, 2500);
  setInterval(() => { void tick(false); }, config.telegramWatchMs);
}
