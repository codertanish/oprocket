import { app } from 'electron'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { EngineClient, EngineError } from '@oprocket/engine-client'
import type { EngineStatus } from '@shared/types'

export interface RpcOk<T = unknown> { ok: true; result: T }
export interface RpcErr { ok: false; error: { code?: number; message: string } }

/** Where the engine jar / bundled JRE live: next to the exe when packaged, in the repo in development. */
export function enginePaths(): { jarPath?: string; runtimeDir?: string } {
  if (app.isPackaged) {
    return {
      jarPath: join(process.resourcesPath, 'engine', 'oprocket-engine.jar'),
      runtimeDir: join(process.resourcesPath, 'runtime')
    }
  }
  // development: the jar built by scripts/build-engine in the repo (client's own default breaks once bundled)
  return { jarPath: join(app.getAppPath(), '..', 'engine', 'build', 'libs', 'oprocket-engine.jar') }
}

/**
 * Workaround for engine/protocol issue: the bridge can emit bare `Infinity` / `NaN` (e.g. motor "plugged" delays), which is not valid
 * JSON, so engine-client silently drops the whole response line and the call never settles. We watch the same stdout, and for any line
 * strict JSON rejects we repair the non-finite tokens and settle the pending call ourselves.
 */
function tolerateNonFiniteJson(client: EngineClient): void {
  const c = client as any
  const proc = c.proc
  if (!proc?.stdout) return
  let buf = ''
  proc.stdout.on('data', (chunk: string) => {
    buf += chunk
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line || !/(Infinity|NaN)/.test(line)) continue
      try { JSON.parse(line); continue } catch { /* needs repair */ }
      try {
        const fixed = line.replace(/([\[,:])\s*-?Infinity/g, (m, p) => p + (m.includes('-') ? '-1e999' : '1e999')).replace(/([\[,:])\s*NaN/g, '$1null')
        const msg = JSON.parse(fixed)
        const p = c.pending.get(msg.id)
        if (!p) continue
        c.pending.delete(msg.id)
        if (msg.error) p.reject(new EngineError(msg.error.message, msg.error.code)); else p.resolve(msg.result)
      } catch { /* give up on this line */ }
    }
  })
}

/** Kill a process and its children (the `java` launcher on Windows may be a shim that spawns the real JVM). */
function killTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => undefined)
  else { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
}

export class EngineManager {
  private client: EngineClient | null = null
  private status: EngineStatus = { state: 'starting', attempt: 1 }
  private listeners = new Set<(s: EngineStatus) => void>()
  private epoch = 0
  private stopping = false
  private crashTimes: number[] = []
  private booting: Promise<void> | null = null
  readonly logTail: string[] = []

  getStatus(): EngineStatus { return this.status }
  onStatus(cb: (s: EngineStatus) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb) }

  private set(s: EngineStatus): void {
    this.status = s
    for (const l of this.listeners) l(s)
  }

  start(attempt = 1): Promise<void> {
    if (this.booting) return this.booting
    this.set({ state: 'starting', attempt })
    const p = this.boot().finally(() => { this.booting = null })
    this.booting = p
    return p
  }

  private async boot(): Promise<void> {
    const paths = enginePaths()
    const client = new EngineClient({
      ...paths,
      onLog: (s) => { this.logTail.push(s); if (this.logTail.length > 200) this.logTail.shift() }
    })
    this.client = client
    try {
      const info = await client.start()
      tolerateNonFiniteJson(client)
      this.epoch++
      this.set({ state: 'ready', epoch: this.epoch, info })
      ;(client as any).proc?.on('exit', (code: number | null) => this.onExit(client, code))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.client = null
      let kind: 'missing-jar' | 'missing-java' | 'crashed' | 'other' = 'other'
      if (/jar not found/i.test(msg)) kind = 'missing-jar'
      else if (/ENOENT|failed to start/i.test(msg)) kind = 'missing-java'
      this.set({ state: 'error', message: msg, kind })
    }
  }

  private onExit(client: EngineClient, code: number | null): void {
    if (this.stopping || client !== this.client) return
    this.client = null
    const now = Date.now()
    this.crashTimes = this.crashTimes.filter((t) => now - t < 60_000)
    this.crashTimes.push(now)
    if (this.crashTimes.length > 3) {
      this.set({ state: 'error', kind: 'crashed', message: `The engine process keeps exiting (code ${code}).\n${this.logTail.slice(-8).join('')}` })
      return
    }
    void this.start(this.crashTimes.length + 1)
  }

  async restart(): Promise<void> {
    this.crashTimes = []
    await this.shutdown(false)
    await this.start()
  }

  async shutdown(final = true): Promise<void> {
    this.stopping = true
    const c = this.client
    this.client = null
    const pid = (c as any)?.proc?.pid as number | undefined
    try { await c?.stop() } catch { /* ignore */ }
    killTree(pid)
    this.stopping = !final ? false : true
  }

  async call(method: string, params: Record<string, unknown> = {}): Promise<RpcOk | RpcErr> {
    if (this.booting) await this.booting.catch(() => undefined)
    if (this.status.state !== 'ready' || !this.client) {
      const m = this.status.state === 'error' ? this.status.message : 'Engine is not running'
      return { ok: false, error: { code: -1, message: m } }
    }
    try {
      return { ok: true, result: await this.client.call(method, params) }
    } catch (e) {
      if (e instanceof EngineError) return { ok: false, error: { code: e.code, message: e.message } }
      return { ok: false, error: { message: e instanceof Error ? e.message : String(e) } }
    }
  }
}

export function jarExists(): boolean {
  const p = enginePaths().jarPath
  return !p || existsSync(p)
}
