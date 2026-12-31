import { McpServer, ProtocolError, ProtocolErrorCode, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { EngineHost } from "./engine.js";
import { GUIDE_MD, SERVER_INSTRUCTIONS } from "./guide.js";
import { treeText } from "./model.js";
import { fetchConfigs, fetchRocket, findExample, listExamples, summaryText } from "./rocket.js";
import { registerAnalysisTools } from "./tools/analysis.js";
import { CAD_RULES_MD, registerCadTools } from "./tools/cad.js";
import { registerDesignTools } from "./tools/design.js";
import { registerFeatureTools } from "./tools/features.js";
import { makeDefine } from "./tools/define.js";
import { registerProjectTools } from "./tools/project.js";
import { registerSimulationTools } from "./tools/simulation.js";

export const SERVER_NAME = "oprocket-mcp-server";
export const SERVER_VERSION = "1.0.0";

/** Build a fresh McpServer wired to the shared engine host. (serveStdio / createMcpHandler call this per connection / request.) */
export function createServer(host: EngineHost): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: SERVER_INSTRUCTIONS });
  const define = makeDefine(server, host);
  registerProjectTools(define, host);
  registerDesignTools(define);
  registerAnalysisTools(define);
  registerFeatureTools(define);
  registerSimulationTools(define);
  registerCadTools(define, host);
  registerResources(server, host);
  registerPrompts(server);
  return server;
}

function registerResources(server: McpServer, host: EngineHost): void {
  server.registerResource(
    "guide",
    "oprocket://guide",
    {
      title: "OPRocket guide",
      description: "Units, coordinate system, stability rules of thumb and the typical design -> simulate workflow. Read this first.",
      mimeType: "text/markdown",
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE_MD }] })
  );

  server.registerResource(
    "cad-rules",
    "oprocket://cad-rules",
    {
      title: "CAD naming rules",
      description: "How to name parts in Onshape / other CAD so oprocket_import_cad recognises them (prefixes, hints, units, axis).",
      mimeType: "text/markdown",
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: CAD_RULES_MD }] })
  );

  server.registerResource(
    "example",
    new ResourceTemplate("oprocket://examples/{name}", {
      list: async () => ({
        resources: listExamples().map((e) => ({
          uri: `oprocket://examples/${encodeURIComponent(e.name)}`,
          name: e.name,
          title: e.name,
          description: `Bundled example design (${e.file}). Open for editing with oprocket_open_rocket.`,
          mimeType: "text/markdown",
        })),
      }),
    }),
    {
      title: "Example rocket design",
      description: "Summary (mass, CG, CP, stability) and component tree of a bundled example .ork. Read-only: open it with oprocket_open_rocket to edit or simulate.",
      mimeType: "text/markdown",
    },
    async (uri, vars) => {
      const raw = Array.isArray(vars.name) ? vars.name[0] : vars.name;
      let name = String(raw ?? "");
      try {
        name = decodeURIComponent(name);
      } catch {
        /* keep raw */
      }
      const ex = findExample(name);
      if (!ex) {
        throw new ResourceNotFoundError(uri.href);
      }
      const text = await host.exclusive(async (call) => {
        const doc = await call<{ docId: string }>("doc.open", { path: ex.path });
        try {
          const r = await fetchRocket(call, doc.docId);
          const configs = await fetchConfigs(call, doc.docId);
          return `# ${ex.name}\n\nFile: ${ex.path}\n\n${summaryText(r.summary, configs)}\n\n## Component tree\n\n\`\`\`\n${treeText(r.tree)}\n\`\`\`\n`;
        } finally {
          await call("doc.close", { docId: doc.docId }).catch(() => undefined);
        }
      });
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );

  server.registerResource(
    "open-rocket",
    new ResourceTemplate("oprocket://rocket/{rocket_id}", {
      list: async () => {
        const docs = await host.call<{ documents: { docId: string; name: string }[] }>("doc.list").catch(() => ({ documents: [] }));
        return {
          resources: docs.documents.map((d) => ({
            uri: `oprocket://rocket/${d.docId}`,
            name: d.docId,
            title: `Open rocket: ${d.name}`,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    {
      title: "Open rocket (live)",
      description: "Current summary and component tree of a rocket that is open in the engine.",
      mimeType: "text/markdown",
    },
    async (uri, vars) => {
      const id = String(Array.isArray(vars.rocket_id) ? vars.rocket_id[0] : vars.rocket_id);
      if (!/^doc-\d+$/.test(id)) {
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Rocket ids look like 'doc-1', got '${id}'. See oprocket_list_open_rockets.`);
      }
      const text = await host
        .exclusive(async (call) => {
          const r = await fetchRocket(call, id);
          const configs = await fetchConfigs(call, id);
          return `# ${r.summary.name} (${id})\n\n${summaryText(r.summary, configs)}\n\n\`\`\`\n${treeText(r.tree)}\n\`\`\`\n`;
        })
        .catch(() => {
          throw new ResourceNotFoundError(uri.href);
        });
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );
}

function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "design_rocket_for_altitude",
    {
      title: "Design a rocket for a target altitude",
      description: "Guided workflow: design a stable model rocket that reaches a target apogee, verified with the real OpenRocket simulation.",
      argsSchema: z.object({
        target_altitude: z.string().describe('Target apogee, e.g. "300 m" or "1000 ft".'),
        max_diameter: z.string().optional().describe('Body tube outer diameter limit, e.g. "29 mm" (default: pick a standard size).'),
        motor_class: z.string().optional().describe('Preferred motor impulse class letter(s), e.g. "C" or "E-F" (default: whatever reaches the goal).'),
      }),
    },
    async ({ target_altitude, max_diameter, motor_class }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Design a single-stage model rocket that reaches an apogee of about ${target_altitude}` +
              (max_diameter ? ` with a body diameter of at most ${max_diameter}` : "") +
              (motor_class ? ` using a class ${motor_class} motor` : "") +
              `.\n\nUse the oprocket_* tools; do not estimate physics yourself. Steps:\n` +
              `1. Read oprocket://guide if you have not.\n` +
              `2. oprocket_new_rocket, then add NoseCone, BodyTube, 3-4 TrapezoidFinSet fins on the body tube, an InnerTube motor mount in the tube, and a Parachute + ShockCord.\n` +
              `3. oprocket_find_motors (diameter must match the mount) and oprocket_assign_motor.\n` +
              `4. oprocket_stability: iterate on fin size/position until the margin is 1-2 calibers WITH the motor loaded.\n` +
              `5. oprocket_create_simulation + oprocket_run_simulation with options {"randomSeed": 1, "windSpeedAverage": "2 m/s"}. Check apogee, off-rod velocity >= 15 m/s and ground-hit velocity < 6 m/s.\n` +
              `6. If apogee is off, change the motor or mass, or use oprocket_sweep, and re-run. Finish with a short report: final dimensions (mm and inches), motor, stability, apogee, and the saved file path (oprocket_save_rocket).`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "check_stability",
    {
      title: "Check rocket stability",
      description: "Open a rocket file (or use an open rocket) and give a stability verdict with concrete fixes.",
      argsSchema: z.object({
        rocket: z.string().describe("Path or example name of a .ork file, or an already-open rocket_id like 'doc-1'."),
      }),
    },
    async ({ rocket }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Check the stability of this rocket: ${rocket}.\n` +
              `1. If it is a rocket_id (doc-N) use it; otherwise open it with oprocket_open_rocket.\n` +
              `2. Make sure a motor is assigned (oprocket_list_flight_configs / oprocket_assign_motor); stability without a motor is misleading.\n` +
              `3. Call oprocket_stability at Mach 0.3 and also at the speed it will actually fly (oprocket_run_simulation max Mach), AOA 0 and 5 degrees.\n` +
              `4. Report CG, CP, margin in calibers at launch and burnout and the verdict (<1 unstable, 1-2 good, >2 overstable).\n` +
              `5. If outside 1-2 calibers, propose concrete changes (fin span/root chord/sweep, fin position, nose weight), apply the best with oprocket_edit_component and show before/after margins.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "wind_sensitivity_study",
    {
      title: "Wind sensitivity study",
      description: "Quantify how wind speed changes apogee and stability for an open rocket's simulation.",
      argsSchema: z.object({
        rocket_id: z.string().describe("Open rocket id, e.g. 'doc-1' (must have a motor and a simulation)."),
        max_wind: z.string().optional().describe('Highest wind speed to test, default "10 m/s".'),
      }),
    },
    async ({ rocket_id, max_wind }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `For rocket ${rocket_id}: first fix the simulation's randomSeed (oprocket_set_simulation_options), then run oprocket_sweep with parameter "windSpeedAverage" over a range from 0 to ${max_wind ?? "10 m/s"} in 6 steps. ` +
              `Summarise how apogee, max velocity and ground-hit velocity change, say at what wind speed the rocket should not be flown (e.g. apogee loss > 20% or stability issues), and note launch rod length/angle recommendations.`,
          },
        },
      ],
    })
  );
}
