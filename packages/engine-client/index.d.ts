export interface EngineClientOptions { javaPath?: string; runtimeDir?: string; jarPath?: string; onLog?: (s: string) => void }
export class EngineError extends Error { code: number }
export class EngineClient {
  constructor(opts?: EngineClientOptions);
  start(): Promise<{ engine: string; openrocketVersion: string; bridgeVersion: string; java: string; units: string }>;
  call<T = any>(method: string, params?: Record<string, unknown>): Promise<T>;
  stop(): Promise<void>;
}
export function resolveJava(opts?: EngineClientOptions): string;
export function resolveJar(opts?: EngineClientOptions): string;
