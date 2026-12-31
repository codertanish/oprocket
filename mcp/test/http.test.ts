/** The same server over Streamable HTTP (localhost only): `oprocket-mcp --http --port N`. */
import { spawn, type ChildProcess } from "node:child_process";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE, SERVER_JS, wrap, type Session } from "./helpers.js";

let child: ChildProcess;
let s: Session;
const port = 3400 + Math.floor(Math.random() * 500);

beforeAll(async () => {
  child = spawn(process.execPath, [SERVER_JS, "--http", "--port", String(port)], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("HTTP server did not start")), 20_000);
    child.stderr!.on("data", (d) => {
      if (String(d).includes("listening on")) {
        clearTimeout(t);
        resolve();
      }
    });
    child.on("exit", (c) => reject(new Error(`server exited early (${c})`)));
  });
  const client = new Client({ name: "http-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  s = wrap(client);
});

afterAll(async () => {
  await s?.close().catch(() => undefined);
  child?.kill();
});

describe("streamable HTTP transport", () => {
  it("serves tools and runs a real flight", async () => {
    const { tools } = await s.client.listTools();
    expect(tools.length).toBeGreaterThanOrEqual(26);
    const o = await s.call("oprocket_open_rocket", { path: EXAMPLE });
    expect(o.isError, o.text).toBe(false);
    expect(o.data.summary.stability.calibers_launch).toBeCloseTo(2.398, 2);
    // state (open rockets) lives in the shared engine, so it survives across stateless HTTP requests
    const list = await s.call("oprocket_list_open_rockets");
    expect(list.data.rockets.map((r: any) => r.rocket_id)).toContain(o.data.rocket_id);
    const r = await s.call("oprocket_run_simulation", { rocket_id: o.data.rocket_id, simulation_id: "1", options: { randomSeed: 1 }, max_rows: 5 });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.results.apogee.value).toBeGreaterThan(49);
  });
});
