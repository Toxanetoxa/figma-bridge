import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(dir, "src", "main.js"), "utf8");
writeFileSync(join(dir, "code.js"), main);
writeFileSync(join(dir, "ui.html"), readFileSync(join(dir, "src", "ui.html"), "utf8"));
console.log("Built Figma Bridge plugin:", main.length, "chars");
