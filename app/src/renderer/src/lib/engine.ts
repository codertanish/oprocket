export const rpc = <T = any>(method: string, params?: Record<string, unknown>): Promise<T> => window.oprocket.engine.call<T>(method, params)

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
export function errCode(e: unknown): number | undefined {
  return (e as { code?: number })?.code
}
