import fs from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import type { Call, EngineHost } from "../engine.js";
import { ToolError } from "../errors.js";
import { compactNode, treeText, type RocketView } from "../model.js";
import {
  examplesDir,
  fetchConfigs,
  fetchRocket,
  isInsideExamples,
  listExamples,
  resolveRocketPath,
  assertPathAllowed,
  summaryData,
  summaryText,
} from "../rocket.js";
import { mdTable, ok } from "../util.js";
import type { Define } from "./define.js";

const rocketId = z
  .string()
  .min(1)
  .describe("Rocket document id returned by oprocket_new_rocket / oprocket_open_rocket (looks like 'doc-1').");

interface DocBrief {
  docId: string;
  name: string;
  path: string | null;
  simulationCount: number;
}

async function viewResult(call: Call, r: RocketView, head: string, extra: Record<string, unknown>) {
  const configs = await fetchConfigs(call, r.docId);
  return ok(`${head}\n\n${summaryText(r.summary, configs)}\n\nComponent tree (ids in [brackets]; x = distance from nose tip):\n${treeText(r.tree)}`, {
    rocket_id: r.docId,
    ...extra,
    summary: summaryData(r.summary, configs),
    tree: compactNode(r.tree, true),
  });
}

export function registerProjectTools(define: Define, host: EngineHost): void {
  define(
    "oprocket_new_rocket",
    {
      title: "New rocket",
      description: `Create a new empty rocket design in the engine and return its rocket_id.

The new rocket contains just an empty sustainer stage. Build it with oprocket_add_component (nose cone, body tube, fins, ...), assign a motor with oprocket_assign_motor, then check oprocket_stability and run oprocket_run_simulation.

Units: bare numbers are SI (m, kg, rad, m/s); strings with units like "25 mm" are accepted everywhere.`,
      inputSchema: z.strictObject({
        name: z.string().min(1).max(120).optional().describe("Display name of the rocket, e.g. 'Skyward 1'."),
      }),
    },
    async ({ name }, call) => {
      const doc = await call<DocBrief>("doc.new");
      host.lostState = false;
      if (name) {
        const r0 = await fetchRocket(call, doc.docId);
        await call("component.setProperties", { docId: doc.docId, id: r0.tree.id, properties: { name } });
      }
      const r = await fetchRocket(call, doc.docId);
      return viewResult(call, r, `Created empty rocket "${r.tree.name}" as ${doc.docId}.`, { name: r.tree.name });
    }
  );

  define(
    "oprocket_open_rocket",
    {
      title: "Open rocket file",
      description: `Open an OpenRocket (.ork) or RockSim (.rkt) design file and return its rocket_id, summary (mass, CG, CP, stability) and component tree.

'path' is an absolute file path, or simply the name of a bundled example (e.g. "A simple model rocket"; see oprocket_list_examples). Opening a file never modifies it; use oprocket_save_rocket to write changes. Opening the same file twice gives two independent documents.`,
      inputSchema: z.strictObject({
        path: z.string().min(1).describe("Absolute path to a .ork/.rkt file, or the name of a bundled example."),
      }),
    },
    async ({ path: p }, call) => {
      const file = resolveRocketPath(p);
      const doc = await call<DocBrief & { loadWarnings?: string[] }>("doc.open", { path: file });
      host.lostState = false;
      const r = await fetchRocket(call, doc.docId);
      const warn = doc.loadWarnings ?? [];
      const head =
        `Opened "${doc.name}" from ${file} as ${doc.docId} (${doc.simulationCount} simulation(s) stored in the file; see oprocket_list_simulations).` +
        (warn.length ? `\nLoad warnings: ${warn.join("; ")}` : "");
      return viewResult(call, r, head, { name: doc.name, path: file, simulation_count: doc.simulationCount, load_warnings: warn });
    }
  );

  define(
    "oprocket_save_rocket",
    {
      title: "Save rocket",
      description: `Save a rocket to an OpenRocket .ork file.

Safety: an existing file is only overwritten when overwrite=true. Bundled example files are never overwritten. If 'path' is omitted the rocket is written back to the file it was opened from (which requires overwrite=true). Parent directories are created. Only the .ork format can be written.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        path: z.string().min(1).optional().describe("Target .ork path (absolute recommended). Omit to save over the file the rocket was opened from."),
        overwrite: z.boolean().default(false).describe("Allow replacing an existing file."),
      }),
      destructive: true,
      idempotent: true,
    },
    async ({ rocket_id, path: p, overwrite }, call) => {
      let target = p;
      if (!target) {
        const { documents } = await call<{ documents: DocBrief[] }>("doc.list");
        const d = documents.find((x) => x.docId === rocket_id);
        if (!d) throw new ToolError(`Unknown rocket_id '${rocket_id}'. Open rockets: ${documents.map((x) => x.docId).join(", ") || "(none)"}.`);
        if (!d.path) throw new ToolError(`Rocket ${rocket_id} was created in memory and has no file yet: pass 'path', e.g. "C:/rockets/${d.name.replace(/\W+/g, "_")}.ork".`);
        target = d.path;
      }
      target = path.resolve(target);
      if (/\.rkt$/i.test(target)) throw new ToolError("OpenRocket can only write .ork files. Use a path ending in .ork.");
      if (!/\.ork$/i.test(target)) target += ".ork";
      if (isInsideExamples(target)) {
        throw new ToolError(`Refusing to write into the bundled examples directory (${examplesDir()}). Save a copy somewhere else, e.g. in your project folder.`);
      }
      assertPathAllowed(target, "write");
      if (fs.existsSync(target) && !overwrite) {
        throw new ToolError(`${target} already exists. Pass overwrite=true to replace it, or choose a different path.`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const res = await call<{ path: string }>("doc.save", { docId: rocket_id, path: target });
      const size = fs.existsSync(res.path) ? fs.statSync(res.path).size : 0;
      return ok(`Saved ${rocket_id} to ${res.path} (${size} bytes).`, { rocket_id, path: res.path, size_bytes: size });
    }
  );

  define(
    "oprocket_close_rocket",
    {
      title: "Close rocket",
      description: "Close a rocket document and free its memory. Unsaved changes are discarded (save first with oprocket_save_rocket). The rocket_id becomes invalid.",
      inputSchema: z.strictObject({ rocket_id: rocketId }),
      destructive: true,
      idempotent: true,
    },
    async ({ rocket_id }, call) => {
      const { documents } = await call<{ documents: DocBrief[] }>("doc.list");
      if (!documents.some((d) => d.docId === rocket_id)) {
        throw new ToolError(`Unknown rocket_id '${rocket_id}'. Open rockets: ${documents.map((d) => d.docId).join(", ") || "(none)"}.`);
      }
      await call("doc.close", { docId: rocket_id });
      return ok(`Closed ${rocket_id}.`, { rocket_id, closed: true });
    }
  );

  define(
    "oprocket_list_open_rockets",
    {
      title: "List open rockets",
      description: "List the rocket documents currently open in the engine (rocket_id, name, file path, number of simulations). Use it to recover a forgotten rocket_id.",
      inputSchema: z.strictObject({}),
      readOnly: true,
    },
    async (_args, call) => {
      const { documents } = await call<{ documents: DocBrief[] }>("doc.list");
      const text = documents.length
        ? mdTable(
            ["rocket_id", "name", "file", "simulations"],
            documents.map((d) => [d.docId, d.name, d.path ?? "(unsaved)", d.simulationCount])
          )
        : "No rockets are open. Use oprocket_new_rocket or oprocket_open_rocket.";
      return ok(text, {
        rockets: documents.map((d) => ({ rocket_id: d.docId, name: d.name, path: d.path, simulation_count: d.simulationCount })),
      });
    }
  );

  define(
    "oprocket_list_examples",
    {
      title: "List example rockets",
      description: `List the bundled example designs (OpenRocket's own .ork examples: simple model rocket, two-stage, clustered motors, ...). Open one with oprocket_open_rocket using its name or path. The directory can be changed with env OPROCKET_EXAMPLES_DIR.`,
      inputSchema: z.strictObject({}),
      readOnly: true,
    },
    async () => {
      const ex = listExamples();
      if (ex.length === 0) {
        throw new ToolError(`No example designs found. Set OPROCKET_EXAMPLES_DIR to a folder of .ork files (looked in: ${examplesDir() ?? "<repo>/examples"}).`);
      }
      return ok(
        `${ex.length} example(s) in ${examplesDir()}:\n` + ex.map((e) => `- ${e.name}`).join("\n") + `\n\nOpen with oprocket_open_rocket path="<name>".`,
        { directory: examplesDir(), examples: ex }
      );
    }
  );
}
