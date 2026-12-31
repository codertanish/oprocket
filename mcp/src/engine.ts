import { EngineClient, EngineError } from "@oprocket/engine-client";

/** A function that calls one engine RPC method. */
export type Call = <T = any>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** Error thrown when the engine process is missing, crashed, or hung. Message is agent-facing. */
export class EngineUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineUnavailableError";
  }
}

/** An error reported by the engine itself (the process is fine), tagged with the call that produced it. */
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly method: string,
    readonly params: Record<string, unknown>
  ) {
    super(message);
    this.name = "RpcError";
  }
}

const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_FAST_TIMEOUT_MS = 45_000;
/** methods that legitimately take long (flight simulation) */
const LONG_METHODS = new Set(["sim.run", "doc.open", "doc.save"]);

/**
 * Owns the single long-lived engine process (started lazily) and serialises access to it.
 * Every tool runs inside `exclusive()`, so multi-step operations (add + set + rollback, sweeps) can
 * never interleave with another call, even if the MCP client issues requests in parallel.
 */
export class EngineHost {
  private client: EngineClient | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly timeoutMs: number;
  private readonly fastTimeoutMs: number;
  /** true once the engine had to be restarted (all documents were lost) and no new document exists yet */
  lostState = false;
  startedOnce = false;

  constructor(
    private readonly opts: { jarPath?: string; javaPath?: string; timeoutMs?: number } = {}
  ) {
    this.timeoutMs = opts.timeoutMs ?? Number(process.env.OPROCKET_CALL_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
    this.fastTimeoutMs = Math.min(this.timeoutMs, Number(process.env.OPROCKET_FAST_TIMEOUT_MS ?? DEFAULT_FAST_TIMEOUT_MS));
  }

  private getClient(): EngineClient {
    if (!this.client) {
      this.client = new EngineClient({
        jarPath: this.opts.jarPath,
        javaPath: this.opts.javaPath,
        // never touch stdout; engine logs are only forwarded when explicitly requested
        onLog: process.env.OPROCKET_DEBUG ? (s: string) => process.stderr.write(`[engine] ${s}`) : undefined,
      });
    }
    return this.client;
  }

  private discardClient(): void {
    const c = this.client;
    this.client = null;
    if (c) void c.stop().catch(() => undefined);
  }

  private readonly rawCall: Call = async <T = any>(method: string, params: Record<string, unknown> = {}) => {
    const client = this.getClient();
    let timer: NodeJS.Timeout | undefined;
    const limit = LONG_METHODS.has(method) ? this.timeoutMs : this.fastTimeoutMs;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("__timeout__")), limit);
      });
      const result = await Promise.race([client.call<T>(method, params), timeout]);
      this.startedOnce = true;
      return result;
    } catch (e) {
      if (e instanceof EngineError) throw new RpcError(e.message, e.code, method, params); // engine is fine
      const message = e instanceof Error ? e.message : String(e);
      const hadState = this.startedOnce;
      this.discardClient();
      if (message === "__timeout__") {
        this.lostState = true;
        throw new EngineUnavailableError(
          `The engine did not answer '${method}' within ${Math.round(limit / 1000)} s and was restarted. ` +
            `All open rockets were lost: reopen them with oprocket_open_rocket (save work regularly with oprocket_save_rocket). ` +
            `If this was a simulation, shorten maxSimulationTime / increase timeStep via oprocket_set_simulation_options.`
        );
      }
      if (message.startsWith("Engine jar not found")) {
        throw new EngineUnavailableError(
          `${message}. Build it with scripts/build-engine (see repo README) or point OPROCKET_ENGINE_JAR at oprocket-engine.jar.`
        );
      }
      if (/ENOENT|Engine failed to start/.test(message) && !hadState) {
        throw new EngineUnavailableError(
          `Could not start Java for the engine (${message.split("\n")[0]}). Install Java 17+ or set OPROCKET_JAVA to the java executable.`
        );
      }
      this.lostState = true;
      throw new EngineUnavailableError(
        `The OpenRocket engine process stopped unexpectedly (${message.split("\n")[0]}). It will restart on the next call, ` +
          `but all open rockets were lost: reopen them with oprocket_open_rocket.` +
          (message.includes("\n") ? `\nEngine stderr tail:\n${message.split("\n").slice(1).join("\n").slice(-1200)}` : "")
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  /** Run `fn` with exclusive access to the engine. Calls made through the supplied `call` do not re-queue. */
  exclusive<T>(fn: (call: Call) => Promise<T>): Promise<T> {
    const run = this.tail.then(() => fn(this.rawCall));
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Single serialised call (convenience for resources etc.). */
  call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.exclusive((c) => c<T>(method, params));
  }

  async stop(): Promise<void> {
    // let in-flight work finish first (bounded), then shut the process down
    await Promise.race([this.tail, new Promise((r) => setTimeout(r, 2000))]);
    const c = this.client;
    this.client = null;
    if (c) await c.stop().catch(() => undefined);
  }
}
