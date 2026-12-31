import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_JS = path.resolve(here, "..", "dist", "index.js");
export const REPO = path.resolve(here, "..", "..");
export const EXAMPLE = "A simple model rocket";

export interface Reply {
  text: string;
  data: any;
  isError: boolean;
}

export interface Session {
  client: Client;
  call(name: string, args?: Record<string, unknown>): Promise<Reply>;
  close(): Promise<void>;
}

/** Start the BUILT server over stdio and connect the official MCP SDK client to it. */
export async function startSession(extraEnv: Record<string, string> = {}): Promise<Session> {
  const env: Record<string, string> = { ...getDefaultEnvironment(), ...extraEnv };
  // pass through engine overrides (the SDK only forwards a safe default environment)
  for (const k of ["OPROCKET_ENGINE_JAR", "OPROCKET_JAVA", "OPROCKET_EXAMPLES_DIR"]) {
    if (process.env[k] && !(k in env)) env[k] = process.env[k]!;
  }
  const client = new Client({ name: "oprocket-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER_JS], env, stderr: "ignore" }));
  return wrap(client);
}

export function wrap(client: Client): Session {
  return {
    client,
    async call(name, args = {}) {
      const r: any = await client.callTool({ name, arguments: args });
      const text = (r.content ?? []).map((c: any) => c.text ?? "").join("\n");
      return { text, data: r.structuredContent, isError: !!r.isError };
    },
    close: () => client.close(),
  };
}
