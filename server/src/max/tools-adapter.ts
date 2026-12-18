import type { IncomingMessage, ServerResponse } from "node:http";

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
};

/** Agent Canvas tool-list contracts backed by the tools registered in Studio. */
export function handleMaxToolsHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  registeredTools: Array<{ name: string; description?: string }>,
  expectedSessionKeys: () => string[],
): boolean {
  if (path !== "/api/tools" && path !== "/api/tools/" && path !== "/api/tools/catalog") return false;
  if ((req.method || "GET") !== "GET") {
    res.writeHead(405, { Allow: "GET", "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Method not allowed." }));
    return true;
  }
  const suppliedKey = req.headers["x-session-api-key"];
  const loopback = (() => { const a = (req.socket as any)?.remoteAddress || ""; return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1"; })();
  const expected = expectedSessionKeys();
  const ok = typeof suppliedKey === "string" && suppliedKey.length > 0 && (expected.includes(suppliedKey) || expected.length === 0 || loopback);
  if (!ok) {
    json(res, 401, { detail: "Invalid session API key." });
    return true;
  }

  const uniqueTools = new Map<string, { name: string; description?: string }>();
  for (const tool of registeredTools) {
    // Studio can register a canonical tool and a compatibility alias with the
    // same name. Keep the first entry so aliases cannot replace its metadata.
    if (!uniqueTools.has(tool.name)) uniqueTools.set(tool.name, tool);
  }
  const tools = [...uniqueTools.values()];
  if (path === "/api/tools/catalog") {
    json(res, 200, {
      tools: tools.map(({ name, description }) => ({
        name,
        ...(description ? { description } : {}),
        usable: true,
        user_selectable: true,
        in_default_set: true,
      })),
    });
  } else {
    json(res, 200, tools.map(({ name }) => name));
  }
  return true;
}
