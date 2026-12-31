#!/usr/bin/env node
/**
 * OPRocket MCP server entry point.
 *   oprocket-mcp                     stdio (default; for Claude Desktop / Claude Code)
 *   oprocket-mcp --http [--port N] [--host H]   Streamable HTTP on http://127.0.0.1:3333/mcp
 *
 * IMPORTANT: stdout carries the MCP protocol on stdio. Everything we log goes to stderr.
 */
import { EngineHost } from "./engine.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const log = (...m: unknown[]) => process.stderr.write(`[${SERVER_NAME}] ${m.join(" ")}\n`);

if (flag("--help") || flag("-h")) {
  process.stderr.write(
    `${SERVER_NAME} ${SERVER_VERSION}\n\nUsage: oprocket-mcp [--http] [--port 3333] [--host 127.0.0.1]\n\n` +
      `Environment:\n  OPROCKET_ENGINE_JAR       path to oprocket-engine.jar (default: <repo>/engine/build/libs)\n` +
      `  OPROCKET_JAVA             java executable (default: java on PATH)\n  OPROCKET_EXAMPLES_DIR     folder of example .ork files\n` +
      `  OPROCKET_CALL_TIMEOUT_MS  per-engine-call timeout (default 300000)\n  OPROCKET_DEBUG=1          forward engine stderr\n`
  );
  process.exit(0);
}
if (flag("--version") || flag("-v")) {
  process.stderr.write(`${SERVER_VERSION}\n`);
  process.exit(0);
}

const host = new EngineHost();

let closing = false;
async function shutdown(code = 0): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await host.stop();
  } catch {
    /* ignore */
  }
  process.exit(code);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
process.on("uncaughtException", (e) => log("uncaught exception:", e instanceof Error ? (e.stack ?? e.message) : String(e)));
process.on("unhandledRejection", (e) => log("unhandled rejection:", e instanceof Error ? (e.stack ?? e.message) : String(e)));

async function main(): Promise<void> {
  if (flag("--http")) {
    const [{ createMcpHandler }, { createMcpExpressApp }, { toNodeHandler }] = await Promise.all([
      import("@modelcontextprotocol/server"),
      import("@modelcontextprotocol/express"),
      import("@modelcontextprotocol/node"),
    ]);
    const handler = createMcpHandler(() => createServer(host));
    const app = createMcpExpressApp();
    const nodeHandler = toNodeHandler(handler);
    app.all("/mcp", (req, res) => void nodeHandler(req, res, req.body));
    const port = Number(value("--port") ?? process.env.PORT ?? 3333);
    const bind = value("--host") ?? "127.0.0.1";
    app.listen(port, bind, () => log(`listening on http://${bind}:${port}/mcp (engine starts on first tool call)`));
  } else {
    const { serveStdio } = await import("@modelcontextprotocol/server/stdio");
    serveStdio(() => createServer(host), { onerror: (e) => log("transport error:", e.message) });
    // the client closed the pipe: stop the engine and exit
    process.stdin.on("end", () => void shutdown(0));
    process.stdin.on("close", () => void shutdown(0));
    log(`running on stdio (engine starts on first tool call)`);
  }
}

main().catch((e) => {
  log("fatal:", e instanceof Error ? (e.stack ?? e.message) : String(e));
  void shutdown(1);
});
