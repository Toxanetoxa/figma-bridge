import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { config } from "./config.js";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function randomBase58(bytes = 32) {
  const buf = randomBytes(bytes);
  let n = BigInt("0x" + buf.toString("hex"));
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b === 0) out = "1" + out; else break; }
  return out;
}

export function hashKey(value) {
  return createHash("sha256").update(value).digest("hex");
}

function aesKey() {
  return createHash("sha256").update(config.secret).digest();
}

export function encryptSecret(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${iv.toString("base64")}.${cipher.getAuthTag().toString("base64")}.${enc.toString("base64")}`;
}

export function decryptSecret(value) {
  const [iv, tag, data] = String(value).split(".");
  if (!iv || !tag || !data) return "";
  const decipher = createDecipheriv("aes-256-gcm", aesKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

export function solanaPayUrl({ amountCents, reference, memo }) {
  const params = new URLSearchParams({
    amount: (amountCents / 100).toFixed(2),
    "spl-token": config.usdcMint,
    reference,
    label: "Figma Bridge",
    memo,
  });
  return `solana:${config.walletAddress}?${params.toString()}`;
}

async function rpc(method, params) {
  const res = await fetch(config.solanaRpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || "Solana RPC error");
  return data.result;
}

export async function verifyUsdcPayment({ reference, amountCents }) {
  const signatures = await rpc("getSignaturesForAddress", [reference, { limit: 10 }]);
  for (const entry of Array.isArray(signatures) ? signatures : []) {
    if (entry.err) continue;
    const tx = await rpc("getTransaction", [entry.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
    if (!tx || tx.meta?.err) continue;
    const keys = tx.transaction?.message?.accountKeys ?? [];
    const hasReference = keys.some((k) => (typeof k === "string" ? k : k.pubkey) === reference);
    if (!hasReference) continue;
    const pre = new Map();
    for (const b of tx.meta?.preTokenBalances ?? []) {
      if (b.mint === config.usdcMint && b.owner === config.walletAddress) pre.set(b.accountIndex, b.uiTokenAmount?.uiAmount ?? 0);
    }
    let received = 0;
    for (const b of tx.meta?.postTokenBalances ?? []) {
      if (b.mint !== config.usdcMint || b.owner !== config.walletAddress) continue;
      received += (b.uiTokenAmount?.uiAmount ?? 0) - (pre.get(b.accountIndex) ?? 0);
    }
    if (received * 100 >= amountCents - 1) return entry.signature;
  }
  return null;
}
