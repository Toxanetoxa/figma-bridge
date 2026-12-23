const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { user: null, plans: [], donations: [], wallet: null, currentInvoice: null };

function toast(text) { const el = $("#toast"); el.textContent = text; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3200); }
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "include", headers: { "content-type": "application/json", ...(opts.headers || {}) }, ...opts, body: opts.body !== undefined && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  let data = {}; try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
function openModal(html) { $("#modalBody").innerHTML = html; $("#modal").hidden = false; }
function closeModal() { $("#modal").hidden = true; state.currentInvoice = null; }
$("#modalClose").onclick = closeModal;
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

async function copy(text) { try { await navigator.clipboard.writeText(text); toast("Copied!"); } catch { toast(text); } }

function renderPlans() {
  $("#planGrid").innerHTML = state.plans.map((p) => `
    <article class="plan ${p.id === "starter" ? "hot" : ""}">
      ${p.id === "starter" ? '<span class="badge">Popular</span>' : ""}
      <h3>${esc(p.name)}</h3>
      <div class="price">${p.priceCents === 0 ? "$0" : "$" + (p.priceCents / 100)}<small> / month</small></div>
      <p class="muted" style="margin:0">${esc(p.blurb)}</p>
      <ul><li>✓ ${p.commandsPerMonth.toLocaleString()} Figma actions / month</li><li>✓ Hosted bridge + plugin relay</li><li>✓ Bring your own LLM key</li><li>✓ Screenshot history</li></ul>
      <button class="btn ${p.id === "starter" ? "primary" : "ghost"}" data-plan="${p.id}" ${p.id === "free" ? "disabled" : ""}>${p.id === "free" ? "Current plan" : "Choose " + esc(p.name)}</button>
    </article>`).join("");
  $("#planGrid").querySelectorAll("[data-plan]").forEach((b) => b.onclick = () => {
    if (!state.user) return showAuth("register");
    startInvoice({ kind: "plan", plan: b.dataset.plan });
  });
}
function renderTips(container) {
  const el = $(container); if (!el) return;
  el.innerHTML = state.donations.map((c) => `<button class="btn ghost" data-tip="${c}">$${(c / 100).toFixed(0)} 🍺</button>`).join("");
  el.querySelectorAll("[data-tip]").forEach((b) => b.onclick = () => {
    if (!state.user) return showAuth("login");
    startInvoice({ kind: "donation", amountCents: Number(b.dataset.tip) });
  });
}

function showAuth(mode = "login") {
  openModal(`
    <div class="tabs"><button id="tabLogin" class="${mode === "login" ? "on" : ""}">Sign in</button><button id="tabReg" class="${mode === "register" ? "on" : ""}">Create account</button></div>
    <form id="authForm">
      <label>Email<input id="authEmail" type="email" required placeholder="you@example.com" /></label>
      <label>Password<input id="authPass" type="password" required minlength="8" placeholder="min. 8 characters" /></label>
      <button class="btn primary" style="width:100%;margin-top:14px" type="submit">${mode === "login" ? "Sign in" : "Create free account"}</button>
    </form>
    <p class="muted" style="margin:12px 0 0">Free plan: 100 Figma actions/month. Pay with USDC on Solana.</p>`);
  $("#tabLogin").onclick = () => showAuth("login");
  $("#tabReg").onclick = () => showAuth("register");
  $("#authForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const data = await api(mode === "login" ? "/api/auth/login" : "/api/auth/register", { method: "POST", body: { email: $("#authEmail").value, password: $("#authPass").value } });
      state.user = data.user; closeModal(); toast("Welcome!"); await showApp();
    } catch (err) { toast(err.message); }
  };
}

async function startInvoice(payload) {
  try {
    const { invoice } = await api("/api/billing/invoice", { method: "POST", body: payload });
    state.currentInvoice = invoice;
    openModal(`
      <h2>${invoice.kind === "plan" ? "Upgrade to " + esc(invoice.plan) : "Sponsor Figma Bridge"}</h2>
      <p class="muted" style="margin:0">Send <b style="color:var(--text)">${(invoice.amountCents / 100).toFixed(2)} USDC</b> on Solana to the wallet below. Include memo <code>${esc(invoice.memo)}</code>.</p>
      <div class="paybox">
        <div>Wallet: <code>${esc(invoice.walletAddress)}</code> <button class="btn small ghost" id="copyPayWallet">Copy</button></div>
        <div>Memo: <code>${esc(invoice.memo)}</code> <button class="btn small ghost" id="copyMemo">Copy</button></div>
        <div>USDC mint: <code>${esc(invoice.usdcMint)}</code></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
          <a class="btn primary" href="${esc(invoice.solanaPayUrl)}" target="_blank" rel="noreferrer">Open in Phantom / Solana Pay</a>
          <button class="btn" id="verifyPay">I've paid — verify</button>
        </div>
      </div>
      <p class="muted" id="payStatus">Waiting for payment… verification checks the Solana blockchain via RPC.</p>`);
    $("#copyPayWallet").onclick = () => copy(invoice.walletAddress);
    $("#copyMemo").onclick = () => copy(invoice.memo);
    $("#verifyPay").onclick = async () => {
      const btn = $("#verifyPay"); btn.disabled = true; $("#payStatus").textContent = "Checking Solana RPC…";
      try {
        const result = await api(`/api/billing/invoices/${invoice.id}/verify`, { method: "POST", body: {} });
        if (result.paid) {
          state.user = result.user || state.user; $("#modalBody").innerHTML = `<h2>Thank you! 🍺</h2><p class="muted">Payment confirmed. ${invoice.kind === "plan" ? "Your plan is active." : "You're awesome."}</p><button class="btn primary" onclick="location.reload()">Done</button>`;
          if (invoice.kind === "plan") { await refreshDashboard(); }
        } else { $("#payStatus").textContent = "No payment found yet. Wait a few seconds after sending and try again."; btn.disabled = false; }
      } catch (err) { $("#payStatus").textContent = err.message; btn.disabled = false; }
    };
  } catch (err) { toast(err.message); }
}

async function refreshDashboard() {
  const me = await api("/api/me"); state.user = me.user;
  const plan = state.plans.find((p) => p.id === state.user.plan) || state.plans[0];
  const used = state.user.commandsUsed; const limit = state.user.commandsLimit;
  $("#hello").textContent = "Hey, " + state.user.email;
  $("#usageText").textContent = `Plan: ${state.user.planName} · ${used} / ${limit} actions this month${state.user.planExpiresAt ? " · renews/expires " + new Date(state.user.planExpiresAt).toLocaleDateString() : ""}`;
  $("#usageBar").style.width = Math.min(100, Math.round((used / Math.max(1, limit)) * 100)) + "%";
  $("#planText").textContent = `Current plan: ${state.user.planName}`;
  $("#upgradeGrid").innerHTML = state.plans.filter((p) => p.id !== "free" && p.id !== state.user.plan).map((p) => `<button class="btn ghost" data-upgrade="${p.id}">${esc(p.name)} — $${p.priceCents / 100}/mo</button>`).join("") || '<span class="muted">You are on the top plan 🎉</span>';
  $("#upgradeGrid").querySelectorAll("[data-upgrade]").forEach((b) => b.onclick = () => startInvoice({ kind: "plan", plan: b.dataset.upgrade }));
  const keys = await api("/api/keys");
  $("#keyList").innerHTML = keys.keys.map((k) => `<li><span><b style="color:var(--text)">${esc(k.name)}</b> · <code>${esc(k.prefix)}…</code> ${k.revokedAt ? "· revoked" : k.lastUsedAt ? "· used " + new Date(k.lastUsedAt).toLocaleTimeString() : "· unused"}</span>${k.revokedAt ? "" : `<button class="btn small ghost" data-revoke="${k.id}">Revoke</button>`}</li>`).join("") || '<li>No keys yet.</li>';
  $("#keyList").querySelectorAll("[data-revoke]").forEach((b) => b.onclick = async () => { await api("/api/keys/" + b.dataset.revoke, { method: "DELETE" }); refreshDashboard(); });
  const llm = await api("/api/llm"); $("#llmBase").value = llm.baseUrl; $("#llmModel").value = llm.model; $("#llmStatus").textContent = llm.configured ? "✓ configured" : "not configured yet";
  const inv = await api("/api/billing/invoices");
  $("#invoiceList").innerHTML = inv.invoices.map((i) => `<li><span>${esc(i.kind)}${i.plan ? " · " + esc(i.plan) : ""} · $${(i.amountCents / 100).toFixed(2)}</span><span>${esc(i.status)}</span></li>`).join("") || "<li>No invoices yet.</li>";
  renderTips("#appTips");
}

async function showApp() {
  $("#landing").hidden = true; $("#app").hidden = false; $("#navAuth").textContent = "Dashboard";
  await refreshDashboard();
}
async function boot() {
  try {
    const info = await api("/api/billing/plans");
    state.plans = info.plans; state.donations = info.donations; state.wallet = info.walletAddress;
    renderPlans(); renderTips("#tipGrid");
    const w = $("#walletAddress"); if (w) w.textContent = state.wallet || "not configured yet";
    if ($("#copyWallet")) $("#copyWallet").onclick = () => state.wallet && copy(state.wallet);
    try { const me = await api("/api/me"); state.user = me.user; await showApp(); } catch { $("#app").hidden = true; $("#landing").hidden = false; }
  } catch (e) { toast("Failed to load: " + e.message); }
}
$("#navAuth").onclick = () => { if (state.user) document.getElementById("app").scrollIntoView({ behavior: "smooth" }); else showAuth("login"); };
$("#heroStart").onclick = () => state.user ? showApp() : showAuth("register");
$("#logout").onclick = async () => { await api("/api/auth/logout", { method: "POST", body: {} }); location.reload(); };
$("#createKey").onclick = async () => {
  try {
    const data = await api("/api/keys", { method: "POST", body: { name: $("#keyName").value || "default" } });
    const box = $("#newKey"); box.hidden = false; box.innerHTML = `Copy this key now — it won't be shown again:<br/><b>${esc(data.key.key)}</b> <button class="btn small" id="copyNewKey">Copy</button>`;
    $("#copyNewKey").onclick = () => copy(data.key.key); $("#keyName").value = ""; refreshDashboard();
  } catch (err) { toast(err.message); }
};
$("#saveLlm").onclick = async () => {
  try {
    await api("/api/llm", { method: "PUT", body: { baseUrl: $("#llmBase").value, model: $("#llmModel").value, apiKey: $("#llmKey").value } });
    $("#llmKey").value = ""; $("#llmStatus").textContent = "✓ saved"; toast("LLM config saved");
  } catch (err) { toast(err.message); }
};
async function pollCommand(id) {
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    const { command } = await api("/api/commands/" + id);
    if (command.status === "done" || command.status === "error") return command;
    $("#genStatus").textContent = `Waiting for Figma plugin… (${command.status})`;
  }
  throw new Error("Timed out waiting for plugin. Is Figma Bridge plugin open in Cloud mode?");
}
$("#generate").onclick = async () => {
  const prompt = $("#prompt").value.trim(); if (!prompt) return toast("Write a prompt first");
  const btn = $("#generate"); btn.disabled = true; $("#genResult").hidden = true; $("#genShot").hidden = true; $("#genStatus").textContent = "Calling your LLM…";
  try {
    const data = await api("/api/ai/generate", { method: "POST", body: { prompt } });
    $("#genStatus").textContent = "Code generated. Waiting for Figma plugin…";
    const command = await pollCommand(data.commandId);
    $("#genStatus").textContent = command.status === "done" ? "✓ Applied in Figma" : "✗ " + (command.error || "error");
    $("#genResult").hidden = false; $("#genResult").textContent = JSON.stringify(command.result ?? command.error, null, 2);
    if (command.screenshotUrl) { const img = $("#genShot"); img.src = command.screenshotUrl + "?t=" + Date.now(); img.hidden = false; }
    refreshDashboard().catch(() => {});
  } catch (err) { $("#genStatus").textContent = "✗ " + err.message; }
  finally { btn.disabled = false; }
};
boot();

// --- landing motion: reveal on scroll, cursor spotlight on feature cards, glass header ---
const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }, { threshold: 0.12 });
document.querySelectorAll(".reveal").forEach((el) => { if (!el.classList.contains("reveal")) return; io.observe(el); });
document.querySelectorAll(".feature").forEach((card) => {
  card.addEventListener("pointermove", (e) => { const r = card.getBoundingClientRect(); card.style.setProperty("--mx", (e.clientX - r.left) + "px"); card.style.setProperty("--my", (e.clientY - r.top) + "px"); });
});
const topEl = document.getElementById("top");
const onScroll = () => topEl && topEl.classList.toggle("scrolled", window.scrollY > 12);
window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
