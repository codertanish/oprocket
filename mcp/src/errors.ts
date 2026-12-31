import { EngineUnavailableError, RpcError, type Call } from "./engine.js";
import { QuantityError } from "./units.js";

/** An error whose message is written for the calling agent: say what is wrong and how to fix it. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

/** Short stable code names for engine error codes (documented in docs/PROTOCOL.md). */
const CODE_NAMES: Record<number, string> = {
  [-32601]: "unknown_method",
  [-32602]: "bad_params",
  [-32000]: "engine_error",
  [-32001]: "no_such_simulation",
  [-32002]: "no_such_component",
  [-32003]: "file_not_found",
  [-32004]: "invalid_edit",
  [-32005]: "no_such_config",
  [-32006]: "unknown_motor",
  [-32007]: "simulation_not_run",
};

async function openRocketsHint(call: Call): Promise<string> {
  try {
    const { documents } = await call<{ documents: { docId: string; name: string }[] }>("doc.list");
    if (documents.length === 0) return "No rockets are open: use oprocket_new_rocket or oprocket_open_rocket first.";
    return `Open rockets: ${documents.map((d) => `${d.docId} ("${d.name}")`).join(", ")}.`;
  } catch {
    return "Use oprocket_list_open_rockets to see valid rocket_id values.";
  }
}

async function simsHint(call: Call, docId: unknown): Promise<string> {
  if (typeof docId !== "string") return "";
  try {
    const { simulations } = await call<{ simulations: { id: string; name: string }[] }>("sim.list", { docId });
    if (simulations.length === 0) return "This rocket has no simulations: create one with oprocket_create_simulation.";
    return `Simulations in ${docId}: ${simulations.map((s) => `${s.id} ("${s.name}")`).join(", ")}.`;
  } catch {
    return "Use oprocket_list_simulations to see valid simulation_id values.";
  }
}

async function configsHint(call: Call, docId: unknown): Promise<string> {
  if (typeof docId !== "string") return "";
  try {
    const { configs } = await call<{ configs: { id: string; name: string }[] }>("config.list", { docId });
    return `Flight configurations: ${configs.map((c) => `${c.id} (${c.name})`).join(", ")}.`;
  } catch {
    return "Use oprocket_list_flight_configs to see valid config_id values.";
  }
}

/**
 * Turn anything thrown inside a tool into an actionable message for the agent.
 * Never throws; the result is the text of an `isError` tool result.
 */
export async function explainError(e: unknown, call: Call, lostState: boolean): Promise<string> {
  if (e instanceof ToolError) return e.message;
  if (e instanceof QuantityError) return e.message;
  if (e instanceof EngineUnavailableError) return e.message;
  if (e instanceof RpcError) {
    const msg = e.message;
    const docId = e.params.docId;
    const name = CODE_NAMES[e.code] ?? `code ${e.code}`;
    if (/^No such document/.test(msg)) {
      const restarted = lostState
        ? " The engine was restarted after a crash/timeout, which discards all open rockets; reopen your file with oprocket_open_rocket."
        : "";
      return `Unknown rocket_id '${String(docId)}'.${restarted} ${await openRocketsHint(call)}`;
    }
    switch (e.code) {
      case -32001:
        return `${msg}. Unknown simulation_id. ${await simsHint(call, docId)}`;
      case -32002:
        return `${msg}. Call oprocket_get_rocket to list valid component ids (the id of the component tree nodes).`;
      case -32003:
        return `${msg}. Pass an absolute path to an existing .ork or .rkt file; oprocket_list_examples lists the bundled examples.`;
      case -32005:
        return `${msg}. ${await configsHint(call, docId)}`;
      case -32006:
        return `${msg}. Digests come from oprocket_find_motors (field 'digest'); do not invent them.`;
      case -32007:
        return `The simulation has no results yet. Run it first with oprocket_run_simulation.`;
      case -32601:
        return `The engine does not implement '${e.method}' (${msg}). The MCP server and engine jar are probably from different versions: rebuild the engine.`;
      case -32602:
        return `Invalid parameters for ${e.method}: ${msg}.`;
      case -32004:
        return `${msg}.`;
      default:
        return `The engine reported an error during ${e.method} [${name}]: ${msg}`;
    }
  }
  const msg = e instanceof Error ? e.message : String(e);
  return `Unexpected error: ${msg}. The server is still running; check your arguments and try again.`;
}

export function errorResult(text: string): {
  content: { type: "text"; text: string }[];
  isError: true;
} {
  return { content: [{ type: "text", text }], isError: true };
}
