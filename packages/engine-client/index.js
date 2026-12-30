'use strict';
// Spawns the OPRocket engine (Java sidecar wrapping the real OpenRocket core) and speaks
// newline-delimited JSON-RPC over stdio. See docs/PROTOCOL.md.
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const readline = require('node:readline');

function resolveJava(opts) {
  if (opts && opts.javaPath) return opts.javaPath;
  if (process.env.OPROCKET_JAVA) return process.env.OPROCKET_JAVA;
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  if (opts && opts.runtimeDir) {
    const p = path.join(opts.runtimeDir, 'bin', exe);
    if (fs.existsSync(p)) return p; // bundled jlink runtime
  }
  return 'java'; // fall back to PATH (development)
}

function resolveJar(opts) {
  if (opts && opts.jarPath) return opts.jarPath;
  if (process.env.OPROCKET_ENGINE_JAR) return process.env.OPROCKET_ENGINE_JAR;
  return path.resolve(__dirname, '..', '..', 'engine', 'build', 'libs', 'oprocket-engine.jar');
}

class EngineError extends Error {
  constructor(message, code) { super(message); this.name = 'EngineError'; this.code = code; }
}

class EngineClient {
  constructor(opts = {}) {
    this.opts = opts;
    this.nextId = 1;
    this.pending = new Map();
    this.proc = null;
    this.ready = null;
  }

  start() {
    if (this.ready) return this.ready;
    const jar = resolveJar(this.opts);
    if (!fs.existsSync(jar)) {
      return (this.ready = Promise.reject(new Error('Engine jar not found: ' + jar)));
    }
    this.proc = spawn(resolveJava(this.opts), ['-Xss4m', '-jar', jar], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc.stdout.setEncoding('utf8');
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      const p = this.pending.get(msg.id); if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new EngineError(msg.error.message, msg.error.code)); else p.resolve(msg.result);
    });
    this.stderrTail = '';
    this.proc.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d).slice(-8000); if (this.opts.onLog) this.opts.onLog(String(d)); });
    const dead = (why) => { for (const p of this.pending.values()) p.reject(new Error(why + '\n' + this.stderrTail)); this.pending.clear(); this.ready = null; this.proc = null; };
    this.proc.on('error', (e) => dead('Engine failed to start: ' + e.message));
    this.proc.on('exit', (c) => dead('Engine exited (code ' + c + ')'));
    this.ready = this.call('engine.info');
    return this.ready;
  }

  async call(method, params = {}) {
    if (!this.proc && method !== 'engine.info') await this.start();
    if (!this.proc) throw new Error('Engine not running');
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }

  async stop() {
    if (!this.proc) return;
    const proc = this.proc;
    try { await Promise.race([this.call('engine.shutdown'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* ignore */ }
    try { proc.kill(); } catch { /* ignore */ }
  }
}

module.exports = { EngineClient, EngineError, resolveJava, resolveJar };
