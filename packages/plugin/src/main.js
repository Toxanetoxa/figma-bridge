// Figma Bridge — plugin main thread. Executes commands sent from the local daemon.
figma.showUI(__html__, { width: 320, height: 280, title: "Figma Bridge" });

const BUILTINS = {
  whoami() {
    return {
      page: figma.currentPage.name,
      pageId: figma.currentPage.id,
      user: figma.currentUser ? figma.currentUser.name : null,
      selection: figma.currentPage.selection.map((node) => ({ id: node.id, name: node.name, type: node.type })),
    };
  },
  pageInfo() {
    const page = figma.currentPage;
    return {
      page: page.name,
      id: page.id,
      children: page.children.map((node) => ({
        id: node.id,
        name: node.name,
        type: node.type,
        x: Math.round(node.x),
        y: Math.round(node.y),
        w: Math.round(node.width),
        h: Math.round(node.height),
      })),
    };
  },
  selection() {
    return figma.currentPage.selection.map((node) => ({ id: node.id, name: node.name, type: node.type }));
  },
  async screenshot(args = {}) {
    const nodeId = typeof args.nodeId === "string" ? args.nodeId : "";
    const node = nodeId ? await figma.getNodeByIdAsync(nodeId) : figma.currentPage;
    if (!node) throw new Error("Node not found: " + nodeId);
    const rawScale = Number(args.scale);
    const scale = Number.isFinite(rawScale) ? Math.min(4, Math.max(0.1, rawScale)) : 1;
    const bytes = await node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } });
    return { pngBase64: figma.base64Encode(bytes), nodeId: node.id, name: node.name };
  },
};

figma.ui.onmessage = async (msg) => {
  if (!msg || msg.type !== "exec") return;
  try {
    let result;
    if (msg.builtin) {
      const handler = BUILTINS[msg.builtin];
      if (!handler) throw new Error("Unknown builtin: " + msg.builtin);
      result = await handler(msg.args || {});
    } else {
      const fn = new Function("figma", "return (async () => {" + msg.code + "\n})();");
      result = await fn(figma);
    }
    let serialized;
    try { serialized = JSON.parse(JSON.stringify(result === undefined ? null : result)); }
    catch { serialized = String(result); }
    figma.ui.postMessage({ type: "result", id: msg.id, ok: true, result: serialized });
  } catch (error) {
    figma.ui.postMessage({ type: "result", id: msg.id, ok: false, error: String(error && error.stack ? error.stack : error) });
  }
};
