import { db } from "./db.js";
import { getPlan } from "./plans.js";
import { sendTelegram } from "./telegram.js";

const [cmd, email, planId, daysRaw] = process.argv.slice(2);
if (cmd === "telegram-test") {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID first"); process.exit(1); }
  const ok = await sendTelegram("✅ <b>Figma Bridge test</b> — Telegram notifications are working!");
  console.log(ok ? "Sent!" : "Failed — check token/chat id (and that you pressed Start in the bot)");
  process.exit(ok ? 0 : 1);
}
if (cmd !== "grant" || !email || !planId) {
  console.log("Usage: node --experimental-sqlite src/admin.js grant <email> <free|starter|pro> [days=30]");
  process.exit(1);
}
const plan = getPlan(planId);
if (plan.id !== planId) { console.error("Unknown plan:", planId); process.exit(1); }
const user = db.prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email);
if (!user) { console.error("User not found:", email); process.exit(1); }
const days = Math.max(1, Number(daysRaw) || 30);
const expires = plan.id === "free" ? null : new Date(Date.now() + days * 86_400_000).toISOString();
db.prepare("UPDATE users SET plan = ?, plan_expires_at = ? WHERE id = ?").run(plan.id, expires, user.id);
console.log(`Granted ${plan.id} to ${email}${expires ? " until " + expires : ""}`);
