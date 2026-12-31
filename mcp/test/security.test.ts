/** Hardening: path confinement, file-type limits, and HTTP authentication. */
import { spawnSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE, SERVER_JS, startSession, type Session } from "./helpers.js";

let root: string;
let outside: string;
let s: Session;

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-root-"));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-out-"));
  s = await startSession({ OPROCKET_MCP_ROOTS: root });
});
afterAll(async () => {
  await s?.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

describe("file access confinement (OPROCKET_MCP_ROOTS)", () => {
  it("lets bundled examples be opened, saves inside the root, and refuses writes outside it", async () => {
    const o = await s.call("oprocket_open_rocket", { path: EXAMPLE });
    expect(o.isError, o.text).toBe(false);
    const id = o.data.rocket_id;
    const inside = await s.call("oprocket_save_rocket", { rocket_id: id, path: path.join(root, "a.ork") });
    expect(inside.isError, inside.text).toBe(false);
    const out = await s.call("oprocket_save_rocket", { rocket_id: id, path: path.join(outside, "b.ork") });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/only allows files inside/);
    expect(fs.existsSync(path.join(outside, "b.ork"))).toBe(false);
  });
  it("refuses dot-dot escapes and reading files outside the root", async () => {
    const o = await s.call("oprocket_open_rocket", { path: EXAMPLE });
    const sneaky = path.join(root, "..", path.basename(outside), "c.ork");
    const r = await s.call("oprocket_save_rocket", { rocket_id: o.data.rocket_id, path: sneaky });
    expect(r.isError).toBe(true);
    fs.writeFileSync(path.join(outside, "d.ork"), "x");
    const rd = await s.call("oprocket_open_rocket", { path: path.join(outside, "d.ork") });
    expect(rd.isError).toBe(true);
    expect(rd.text).toMatch(/only allows files inside/);
  });
  it("refuses to open files that are not rocket designs", async () => {
    const f = path.join(root, "notes.txt");
    fs.writeFileSync(f, "hello");
    const r = await s.call("oprocket_open_rocket", { path: f });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Only \.ork and \.rkt/);
  });
});

describe("HTTP authentication", () => {
  it("will not listen beyond loopback without a token", () => {
    const r = spawnSync(process.execPath, [SERVER_JS, "--http", "--host", "0.0.0.0", "--port", "3991"], { encoding: "utf8", timeout: 15000, env: { ...process.env, OPROCKET_MCP_TOKEN: "" } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/without authentication/);
  });
  describe("with a token", () => {
    let child: ChildProcess;
    const port = 3900 + Math.floor(Math.random() * 50);
    const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    const post = (auth?: string) =>
      fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(auth ? { authorization: auth } : {}) }, body: init });
    beforeAll(async () => {
      child = spawn(process.execPath, [SERVER_JS, "--http", "--port", String(port)], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, OPROCKET_MCP_TOKEN: "s3cret-token" } });
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("no start")), 20000);
        child.stderr!.on("data", (d) => String(d).includes("listening on") && (clearTimeout(t), resolve()));
      });
    });
    afterAll(() => child?.kill());
    it("rejects missing and wrong tokens, accepts the right one", async () => {
      expect((await post()).status).toBe(401);
      expect((await post("Bearer nope")).status).toBe(401);
      expect((await post("Bearer s3cret-token")).status).toBe(200);
    });
    it("rejects foreign Host and Origin headers (DNS rebinding)", async () => {
      const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer s3cret-token", origin: "http://evil.example" }, body: init });
      expect(r.status).toBe(403);
    });
  });
});
