import type { McpServer } from "@modelcontextprotocol/server";
import type * as z from "zod/v4";
import type { Call, EngineHost } from "../engine.js";
import { errorResult, explainError } from "../errors.js";
import type { ToolResult } from "../util.js";

export interface ToolConfig<S extends z.ZodObject> {
  title: string;
  description: string;
  inputSchema: S;
  /** true when the tool never changes any state */
  readOnly?: boolean;
  /** true when the tool can delete or overwrite something */
  destructive?: boolean;
  /** true when repeating the same call has no additional effect */
  idempotent?: boolean;
}

export type Define = <S extends z.ZodObject>(
  name: string,
  cfg: ToolConfig<S>,
  handler: (args: z.infer<S>, call: Call) => Promise<ToolResult>
) => void;

/**
 * Register a tool whose handler runs with exclusive engine access and whose failures always come back as an
 * `isError` result with an actionable message (the server never throws out of a tool).
 */
export function makeDefine(server: McpServer, host: EngineHost): Define {
  return (name, cfg, handler) => {
    server.registerTool(
      name,
      {
        title: cfg.title,
        description: cfg.description,
        inputSchema: cfg.inputSchema,
        annotations: {
          readOnlyHint: cfg.readOnly ?? false,
          destructiveHint: cfg.readOnly ? false : (cfg.destructive ?? false),
          idempotentHint: cfg.readOnly ? true : (cfg.idempotent ?? false),
          openWorldHint: false,
        },
      },
      (async (args: z.infer<typeof cfg.inputSchema>) =>
        host.exclusive(async (call) => {
          try {
            return await handler(args, call);
          } catch (e) {
            let text: string;
            try {
              text = await explainError(e, call, host.lostState);
            } catch {
              text = e instanceof Error ? e.message : String(e);
            }
            return errorResult(text);
          }
        })) as never
    );
  };
}
