import { createServer } from "node:http";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { db } from "./db.js";
import { DONATION_AMOUNTS, PLANS, getPlan } from "./plans.js";
import { decryptSecret, encryptSecret, hashKey, randomBase58, solanaPayUrl, verifyUsdcPayment } from "./crypto.js";
import { notifyPayment, recordWalletEvent, startTelegramBot } from "./telegram.js";
import { startWalletWatcher } from "./wallet-watcher.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const now = () => new Date().toISOString();
const addDays = (date, days) => new Date(date.getTime() + days * 86_400_000).toISOString();

function json(res, status, data, extraHeaders = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > 3 * 1024 * 1024) { reject(new Error("Body too large")); req.destroy(); return; } chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const idx = part.indexOf("="); if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function hashPassword(password) {
  const salt = randomBytes(16); const hash = scryptSync(password, salt, 32);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}
function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex"); const actual = scryptSync(password, Buffer.from(saltHex, "hex"), 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function createSession(res, userId) {
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(hashKey(token), userId, addDays(new Date(), config.sessionDays), now());
  const cookie = [`fb_session=${token}`, "HttpOnly", "Path=/", "SameSite=Lax", `Max-Age=${config.sessionDays * 86400}`];
  if (config.secureCookies) cookie.push("Secure");
  res.setHeader("Set-Cookie", cookie.join("; "));
}
function sessionUser(req) {
  const token = parseCookies(req).fb_session; if (!token) return null;
  const row = db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").get(hashKey(token), now());
  return row ?? null;
}
function apiKeyAuth(req) {
  const auth = String(req.headers.authorization || ""); const raw = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!raw) return null;
  const row = db.prepare("SELECT k.id AS key_id, k.user_id, u.* FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ? AND k.revoked_at IS NULL").get(hashKey(raw));
  if (!row) return null;
  db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(now(), row.key_id);
  return row;
}
function effectivePlan(user) {
  const plan = getPlan(user.plan);
  if (plan.id !== "free" && user.plan_expires_at && user.plan_expires_at < now()) return getPlan("free");
  return plan;
}
function monthlyUsage(userId) {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  return db.prepare("SELECT COUNT(*) AS c FROM usage_events WHERE user_id = ? AND kind = 'command' AND created_at >= ?").get(userId, start.toISOString()).c;
}
function publicUser(user) {
  const plan = effectivePlan(user); const used = monthlyUsage(user.id);
  return { id: user.id, email: user.email, plan: plan.id, planName: plan.name, planExpiresAt: user.plan_expires_at, commandsUsed: used, commandsLimit: plan.commandsPerMonth };
}

function issueApiKey(user, name) {
  const raw = `fb_live_${randomBytes(24).toString("hex")}`;
  const id = randomUUID();
  db.prepare("INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, user.id, String(name || "default").slice(0, 60), raw.slice(0, 14), hashKey(raw), now());
  return { id, name, prefix: raw.slice(0, 14), key: raw, createdAt: now() };
}
function createCommand(user, body, kind = "command", apiKeyId = null) {
  const plan = effectivePlan(user); const used = monthlyUsage(user.id);
  if (used >= plan.commandsPerMonth) { const err = new Error("Monthly command limit reached. Upgrade your plan or wait for the next month."); err.status = 402; err.code = "quota_exceeded"; throw err; }
  const code = typeof body.code === "string" ? body.code : null;
  const builtin = typeof body.builtin === "string" ? body.builtin : null;
  if (!code && !builtin) { const err = new Error("Provide code or builtin"); err.status = 400; throw err; }
  if (code && process.env.CLOUD_ALLOW_EVAL === "0") { const err = new Error("Eval is disabled on this server"); err.status = 403; throw err; }
  const args = body.args && typeof body.args === "object" ? body.args : {};
  const id = randomUUID();
  db.prepare("INSERT INTO commands (id, user_id, api_key_id, kind, payload, status, created_at) VALUES (?, ?, ?, ?, ?, 'queued', ?)").run(id, user.id, apiKeyId, kind, JSON.stringify({ code, builtin, args }), now());
  db.prepare("INSERT INTO usage_events (user_id, kind, created_at) VALUES (?, 'command', ?)").run(user.id, now());
  return { id, status: "queued", createdAt: now() };
}
function commandDto(row) {
  if (!row) return null;
  return {
    id: row.id, kind: row.kind, status: row.status,
    builtin: row.payload ? JSON.parse(row.payload).builtin : null,
    result: row.result ? JSON.parse(row.result) : null,
    error: row.error, createdAt: row.created_at, completedAt: row.completed_at,
    screenshotUrl: row.screenshot ? `/api/screenshots/${row.id}.png` : null,
  };
}
function createInvoice(user, kind, planId, amountCents) {
  if (!config.walletAddress) { const err = new Error("Payment wallet is not configured on the server yet (CLOUD_WALLET_ADDRESS)."); err.status = 503; throw err; }
  const id = randomUUID(); const reference = randomBase58(32); const memo = `fb-${id.slice(0, 8)}`;
  db.prepare("INSERT INTO invoices (id, user_id, kind, plan, amount_cents, reference, memo, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)").run(id, user.id, kind, planId, amountCents, reference, memo, now());
  return { id, kind, plan: planId, amountCents, reference, memo, status: "pending", solanaPayUrl: solanaPayUrl({ amountCents, reference, memo }), walletAddress: config.walletAddress, usdcMint: config.usdcMint };
}
async function requireUser(req, res, { apiKey = false } = {}) {
  if (apiKey) { const key = apiKeyAuth(req); if (key) return { user: key, keyId: key.key_id }; }
  const user = sessionUser(req);
  if (!user) { json(res, 401, { error: "Unauthorized" }); return null; }
  return { user, keyId: null };
}

async function route(req, res) {
  const url = new URL(req.url || "/", config.publicUrl); const path = url.pathname; const method = req.method || "GET";
  if (method === "GET" && path === "/health") {
    return json(res, 200, { ok: true, service: "figma-bridge-cloud", version: "0.1.0", walletConfigured: Boolean(config.walletAddress) });
  }
  if (method === "POST" && path === "/api/auth/register") {
    const body = await readBody(req); const email = String(body.email || "").trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return json(res, 400, { error: "Enter a valid email" });
    if (String(body.password || "").length < 8) return json(res, 400, { error: "Password must be at least 8 characters" });
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) return json(res, 409, { error: "Email already registered" });
    const id = randomUUID();
    db.prepare("INSERT INTO users (id, email, password_hash, plan, created_at) VALUES (?, ?, ?, 'free', ?)").run(id, email, hashPassword(String(body.password)), now());
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    createSession(res, id); return json(res, 200, { user: publicUser(user) });
  }
  if (method === "POST" && path === "/api/auth/login") {
    const body = await readBody(req); const email = String(body.email || "").trim().toLowerCase();
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user || !checkPassword(String(body.password || ""), user.password_hash)) return json(res, 401, { error: "Invalid email or password" });
    createSession(res, user.id); return json(res, 200, { user: publicUser(user) });
  }
  if (method === "POST" && path === "/api/auth/logout") {
    const token = parseCookies(req).fb_session; if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashKey(token));
    res.setHeader("Set-Cookie", "fb_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0"); return json(res, 200, { ok: true });
  }
  if (method === "GET" && path === "/api/me") {
    const auth = await requireUser(req, res); if (!auth) return;
    return json(res, 200, { user: publicUser(auth.user), walletAddress: config.walletAddress || null, usdcMint: config.usdcMint });
  }
  if (method === "GET" && path === "/api/keys") {
    const auth = await requireUser(req, res); if (!auth) return;
    const rows = db.prepare("SELECT id, name, key_prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC").all(auth.user.id);
    return json(res, 200, { keys: rows.map((k) => ({ id: k.id, name: k.name, prefix: k.key_prefix, createdAt: k.created_at, lastUsedAt: k.last_used_at, revokedAt: k.revoked_at })) });
  }
  if (method === "POST" && path === "/api/keys") {
    const auth = await requireUser(req, res); if (!auth) return;
    const body = await readBody(req); return json(res, 200, { key: issueApiKey(auth.user, body.name) });
  }
  const keyMatch = path.match(/^\/api\/keys\/([^/]+)$/);
  if (method === "DELETE" && keyMatch) {
    const auth = await requireUser(req, res); if (!auth) return;
    db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ?").run(now(), keyMatch[1], auth.user.id);
    return json(res, 200, { ok: true });
  }
  if (method === "GET" && path === "/api/llm") {
    const auth = await requireUser(req, res); if (!auth) return;
    const row = db.prepare("SELECT base_url, model, updated_at FROM llm_settings WHERE user_id = ?").get(auth.user.id);
    return json(res, 200, { baseUrl: row?.base_url ?? "https://api.openai.com/v1", model: row?.model ?? "gpt-4o-mini", configured: Boolean(row), updatedAt: row?.updated_at ?? null });
  }
  if (method === "PUT" && path === "/api/llm") {
    const auth = await requireUser(req, res); if (!auth) return;
    const body = await readBody(req); const baseUrl = String(body.baseUrl || "").replace(/\/$/, "");
    const model = String(body.model || "").trim(); const apiKey = String(body.apiKey || "").trim();
    if (!/^https?:\/\//.test(baseUrl) || !model) return json(res, 400, { error: "baseUrl and model are required" });
    const existing = db.prepare("SELECT api_key_enc FROM llm_settings WHERE user_id = ?").get(auth.user.id);
    const enc = apiKey ? encryptSecret(apiKey) : existing?.api_key_enc;
    if (!enc) return json(res, 400, { error: "API key is required" });
    db.prepare("INSERT INTO llm_settings (user_id, base_url, model, api_key_enc, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET base_url=excluded.base_url, model=excluded.model, api_key_enc=excluded.api_key_enc, updated_at=excluded.updated_at").run(auth.user.id, baseUrl, model, enc, now());
    return json(res, 200, { ok: true, baseUrl, model, configured: true });
  }
  if (method === "POST" && path === "/api/plugin/poll") {
    const key = apiKeyAuth(req); if (!key) return json(res, 401, { error: "Invalid API key" });
    const row = db.prepare("SELECT * FROM commands WHERE user_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT 1").get(key.id);
    if (!row) return json(res, 200, {});
    db.prepare("UPDATE commands SET status = 'running' WHERE id = ?").run(row.id);
    const payload = JSON.parse(row.payload);
    return json(res, 200, { id: row.id, code: payload.code, builtin: payload.builtin, args: payload.args });
  }
  if (method === "POST" && path === "/api/plugin/result") {
    const key = apiKeyAuth(req); if (!key) return json(res, 401, { error: "Invalid API key" });
    const body = await readBody(req); const id = String(body.id || "");
    const row = db.prepare("SELECT * FROM commands WHERE id = ? AND user_id = ?").get(id, key.id);
    if (!row) return json(res, 404, { error: "Unknown command id" });
    const ok = Boolean(body.ok); let result = body.result;
    let screenshot = null;
    if (ok && result && typeof result === "object" && typeof result.pngBase64 === "string") {
      try {
        const buffer = Buffer.from(result.pngBase64, "base64");
        await writeFile(join(config.dataDir, "screenshots", `${id}.png`), buffer);
        screenshot = `${id}.png`; delete result.pngBase64; result.pngUrl = `/api/screenshots/${id}.png`;
      } catch (e) { return json(res, 500, { ok: false, error: `Screenshot save failed: ${e.message}` }); }
    }
    db.prepare("UPDATE commands SET status = ?, result = ?, error = ?, screenshot = ?, completed_at = ? WHERE id = ?")
      .run(ok ? "done" : "error", ok ? JSON.stringify(result ?? null) : null, ok ? null : String(body.error || "Plugin error").slice(0, 4000), screenshot, now(), id);
    return json(res, 200, { ok: true });
  }
  if (method === "POST" && path === "/api/commands") {
    const auth = await requireUser(req, res, { apiKey: true }); if (!auth) return;
    const body = await readBody(req);
    const command = createCommand(auth.user, body, "api", auth.keyId);
    return json(res, 200, { command });
  }
  const cmdMatch = path.match(/^\/api\/commands\/([^/]+)$/);
  if (method === "GET" && cmdMatch) {
    const auth = await requireUser(req, res, { apiKey: true }); if (!auth) return;
    const row = db.prepare("SELECT * FROM commands WHERE id = ? AND user_id = ?").get(cmdMatch[1], auth.user.id);
    if (!row) return json(res, 404, { error: "Command not found" });
    return json(res, 200, { command: commandDto(row) });
  }
  const shotMatch = path.match(/^\/api\/screenshots\/([0-9a-f-]+)\.png$/i);
  if (method === "GET" && shotMatch) {
    const auth = await requireUser(req, res); if (!auth) return;
    const row = db.prepare("SELECT screenshot FROM commands WHERE id = ? AND user_id = ?").get(shotMatch[1], auth.user.id);
    if (!row?.screenshot) return json(res, 404, { error: "Screenshot not found" });
    try { const data = await readFile(join(config.dataDir, "screenshots", row.screenshot)); res.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=300" }); return res.end(data); }
    catch { return json(res, 404, { error: "Screenshot missing" }); }
  }
  if (method === "GET" && path === "/api/billing/plans") {
    return json(res, 200, { plans: PLANS, donations: DONATION_AMOUNTS, walletAddress: config.walletAddress || null, usdcMint: config.usdcMint });
  }
  if (method === "POST" && path === "/api/billing/invoice") {
    const auth = await requireUser(req, res); if (!auth) return;
    const body = await readBody(req); const kind = body.kind === "donation" ? "donation" : "plan";
    let planId = null; let amountCents = 0;
    if (kind === "plan") {
      const plan = getPlan(String(body.plan || "")); if (plan.id === "free") return json(res, 400, { error: "Choose a paid plan" });
      planId = plan.id; amountCents = plan.priceCents;
    } else {
      amountCents = Math.floor(Number(body.amountCents)); if (!DONATION_AMOUNTS.includes(amountCents)) return json(res, 400, { error: "Unsupported donation amount" });
    }
    const invoice = createInvoice(auth.user, kind, planId, amountCents);
    return json(res, 200, { invoice });
  }
  const invVerify = path.match(/^\/api\/billing\/invoices\/([^/]+)\/verify$/);
  if (method === "POST" && invVerify) {
    const auth = await requireUser(req, res); if (!auth) return;
    const invoice = db.prepare("SELECT * FROM invoices WHERE id = ? AND user_id = ?").get(invVerify[1], auth.user.id);
    if (!invoice) return json(res, 404, { error: "Invoice not found" });
    if (invoice.status === "paid") return json(res, 200, { paid: true, invoice: { id: invoice.id, status: "paid", txSignature: invoice.tx_signature }, user: publicUser(auth.user) });
    let signature = null;
    try { signature = await verifyUsdcPayment({ reference: invoice.reference, amountCents: invoice.amount_cents }); }
    catch (e) { return json(res, 502, { error: `Solana verification failed: ${e.message}` }); }
    if (!signature) return json(res, 200, { paid: false, invoice: { id: invoice.id, status: invoice.status } });
    const paidAt = now();
    db.prepare("UPDATE invoices SET status = 'paid', tx_signature = ?, paid_at = ? WHERE id = ?").run(signature, paidAt, invoice.id);
    if (invoice.kind === "plan" && invoice.plan) {
      const current = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id);
      const base = current.plan === invoice.plan && current.plan_expires_at && current.plan_expires_at > paidAt ? new Date(current.plan_expires_at) : new Date();
      db.prepare("UPDATE users SET plan = ?, plan_expires_at = ? WHERE id = ?").run(invoice.plan, addDays(base, 30), auth.user.id);
    }
    recordWalletEvent(signature, invoice.amount_cents, true);
    void notifyPayment({ amountCents: invoice.amount_cents, kind: invoice.kind, plan: invoice.plan, email: auth.user.email, signature });
    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(auth.user.id);
    return json(res, 200, { paid: true, invoice: { id: invoice.id, status: "paid", txSignature: signature }, user: publicUser(updated) });
  }
  if (method === "GET" && path === "/api/billing/invoices") {
    const auth = await requireUser(req, res); if (!auth) return;
    const rows = db.prepare("SELECT id, kind, plan, amount_cents, memo, status, tx_signature, created_at, paid_at FROM invoices WHERE user_id = ? ORDER BY created_at DESC LIMIT 30").all(auth.user.id);
    return json(res, 200, { invoices: rows.map((i) => ({ id: i.id, kind: i.kind, plan: i.plan, amountCents: i.amount_cents, memo: i.memo, status: i.status, txSignature: i.tx_signature, createdAt: i.created_at, paidAt: i.paid_at })) });
  }
  if (method === "POST" && path === "/api/ai/generate") {
    const auth = await requireUser(req, res, { apiKey: true }); if (!auth) return;
    const body = await readBody(req); const prompt = String(body.prompt || "").trim().slice(0, 4000);
    if (!prompt) return json(res, 400, { error: "Prompt is required" });
    const plan = effectivePlan(auth.user);
    if (monthlyUsage(auth.user.id) >= plan.commandsPerMonth) return json(res, 402, { error: "Monthly command limit reached. Upgrade your plan." });
    const settings = db.prepare("SELECT * FROM llm_settings WHERE user_id = ?").get(auth.user.id);
    if (!settings) return json(res, 400, { error: "Configure your LLM provider key first (BYOK)." });
    const system = "You write JavaScript for the Figma Plugin API. Reply with ONLY the body of an async function (no markdown fences, no imports). `figma` is in scope. Create or modify nodes on figma.currentPage, use auto-layout frames and clean visual hierarchy. Never call fetch. Return a short JSON-serializable summary object.";
    let content;
    try {
      const llmRes = await fetch(`${settings.base_url}/chat/completions`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${decryptSecret(settings.api_key_enc)}` },
        body: JSON.stringify({ model: settings.model, temperature: 0.2, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
        signal: AbortSignal.timeout(config.llmTimeoutMs),
      });
      const data = await llmRes.json();
      if (!llmRes.ok) return json(res, 502, { error: data?.error?.message || `LLM HTTP ${llmRes.status}` });
      content = data?.choices?.[0]?.message?.content || "";
    } catch (e) { return json(res, 502, { error: `LLM request failed: ${e.message}` }); }
    const cleaned = String(content).replace(/^```(?:js|javascript)?\s*/i, "").replace(/```\s*$/i, "").trim();
    if (!cleaned) return json(res, 502, { error: "LLM returned empty code" });
    try {
      const command = createCommand(auth.user, { code: cleaned }, "ai", auth.keyId);
      return json(res, 200, { commandId: command.id, code: cleaned });
    } catch (e) { return json(res, e.status || 400, { error: e.message }); }
  }
  if (method === "GET") {
    let name = path === "/" ? "index.html" : path.slice(1);
    if (!name.includes(".")) name += ".html";
    if (/^[a-z0-9._/-]+$/i.test(name) && !name.includes("..") && !name.startsWith("/")) {
      try {
        const data = await readFile(join(PUBLIC_DIR, name));
        const ext = name.split(".").pop();
        const types = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8", json: "application/json; charset=utf-8", svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", md: "text/markdown; charset=utf-8" };
        res.writeHead(200, { "content-type": types[ext] || "application/octet-stream", "cache-control": "no-cache" }); return res.end(data);
      } catch { /* fallthrough 404 */ }
    }
  }
  return json(res, 404, { error: "Not found" });
}

const server = createServer((req, res) => {
  route(req, res).catch((error) => {
    const status = error?.status || 500;
    if (!res.headersSent) json(res, status, { error: error?.message || "Internal error", ...(error?.code ? { code: error.code } : {}) });
    else res.end();
  });
});
server.listen(config.port, config.host, () => {
  console.log(`figma-bridge cloud listening on http://${config.host}:${config.port} (public: ${config.publicUrl})`);
  if (!config.walletAddress) console.log("Warning: CLOUD_WALLET_ADDRESS is not set — crypto checkout is disabled.");
  startTelegramBot();
  startWalletWatcher();
});
