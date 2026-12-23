import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridgeServer } from "../dist/server.js";

test("bridge queue, auth and screenshot persistence", async () => {
  const screenshotDir = await mkdtemp(join(tmpdir(), "figma-bridge-test-"));
  const running = await startBridgeServer({ port: 0, token: "secret-token", screenshotDir, timeoutMs: 5000 });
  try {
    const base = `http://127.0.0.1:${running.port}`;
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const denied = await fetch(`${base}/poll`);
    assert.equal(denied.status, 401);

    const headers = { "content-type": "application/json", authorization: "Bearer secret-token" };
    const commandPromise = fetch(`${base}/cmd`, {
      method: "POST", headers,
      body: JSON.stringify({ builtin: "screenshot", args: { nodeId: "1:2" } }),
    }).then((r) => r.json());
    await new Promise((r) => setTimeout(r, 30));
    const polled = await fetch(`${base}/poll?token=secret-token`).then((r) => r.json());
    assert.equal(polled.builtin, "screenshot");
    assert.deepEqual(polled.args, { nodeId: "1:2" });
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const posted = await fetch(`${base}/result?token=secret-token`, {
      method: "POST", headers, body: JSON.stringify({ id: polled.id, ok: true, result: { pngBase64: png } }),
    }).then((r) => r.json());
    assert.equal(posted.ok, true);
    const result = await commandPromise;
    assert.equal(result.ok, true);
    assert.ok(result.result.pngPath.endsWith(`figma-${polled.id}.png`));
    assert.deepEqual(await readFile(result.result.pngPath), Buffer.from(png, "base64"));

    const bad = await fetch(`${base}/cmd`, { method: "POST", headers, body: JSON.stringify({}) });
    assert.equal(bad.status, 400);
    const code = await fetch(`${base}/cmd`, {
      method: "POST", headers, body: JSON.stringify({ code: "return 1", timeout: 50 }),
    }).then((r) => r.json());
    assert.equal(code.ok, false);
    assert.match(code.error, /TIMEOUT/);
  } finally {
    await running.close();
    await rm(screenshotDir, { recursive: true, force: true });
  }
});
