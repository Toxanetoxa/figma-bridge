import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const cloudUrl = (process.env.FIGMA_BRIDGE_CLOUD_URL || "").replace(/\/$/, "");
const devDomains = ["http://localhost:3927", "http://127.0.0.1:3927", "http://localhost:8787", "http://127.0.0.1:8787"];
const manifest = {
  name: "Figma Bridge",
  id: "142857142857142859",
  api: "1.0.0",
  main: "code.js",
  ui: "ui.html",
  editorType: ["figma"],
  documentAccess: "dynamic-page",
  networkAccess: {
    allowedDomains: cloudUrl ? [cloudUrl] : ["none"],
    devAllowedDomains: devDomains,
  },
};
writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
const main = readFileSync(join(dir, "src", "main.js"), "utf8");
writeFileSync(join(dir, "code.js"), main);
const ui = readFileSync(join(dir, "src", "ui.html"), "utf8").replaceAll("__CLOUD_URL__", cloudUrl || "http://localhost:8787");
writeFileSync(join(dir, "ui.html"), ui);
console.log("Built Figma Bridge plugin. Cloud URL:", cloudUrl || "(local dev only)");
