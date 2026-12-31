/**
 * CAD interchange (Onshape and other CAD programs): export a design as STEP / STL / DXF / SVG / CSV, import a STEP file or parts table as a
 * new design, and describe the part-naming rules. The translation itself lives in the shared @oprocket/cad package (also used by the desktop app).
 */
import fs from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import { AXES, analyzeCad, buildDesign, exportCad, EXPORT_FORMATS, IMPORT_FORMATS, NAMING, type CadAxis, type ExportFormat, type ImportPlan, type RocketNode } from "@oprocket/cad";
import type { EngineHost } from "../engine.js";
import { ToolError } from "../errors.js";
import { treeText } from "../model.js";
import { assertPathAllowed, examplesDir, fetchConfigs, fetchRocket, isInsideExamples, summaryData, summaryText } from "../rocket.js";
import { mdTable, ok } from "../util.js";
import type { Define } from "./define.js";

const MAX_IMPORT_BYTES = 300 * 1024 * 1024;
const FORMATS = Object.keys(EXPORT_FORMATS) as [ExportFormat, ...ExportFormat[]];
const EXPORT_EXT: Record<ExportFormat, string[]> = {
  step: [".step", ".stp"],
  stl: [".stl"],
  "stl-parts": [],
  dxf: [".dxf"],
  svg: [".svg"],
  csv: [".csv"],
};
const PREFIX_IDS = NAMING.PREFIXES.map((p) => p.prefix);

export const CAD_RULES_MD = NAMING.markdown() + `

## Coordinate system and units of the files OPRocket writes
* Units are **millimetres**. The nose tip is at the origin; the rocket axis is **+X** unless you choose another direction with \`axis\` (the direction pointing from the nose tip towards the tail: +X -X +Y -Y +Z -Z). For a Z-up CAD with the rocket standing nose-up, use \`-Z\`.
* Fins stand out from the body in the plane containing the axis. A fin at angle θ points along (0, cos θ, sin θ) in the +X frame (θ is measured from +Y towards +Z).
* The importer detects the axis, the nose side and the unit of a STEP file by itself; \`axis\` / \`units\` override it.
`;

function refuseDotDot(p: string, what: string): void {
  if (p.split(/[\\/]+/).includes("..")) {
    throw new ToolError(`Refusing ${what} '${p}': paths with '..' segments are not accepted. Give an absolute path (or one without '..').`);
  }
}

function table(plan: ImportPlan): string {
  const rows = plan.parts.map((p) => [
    p.key,
    p.name,
    p.status,
    p.include ? `${p.type}${p.summary ? ` - ${p.summary}` : ""}` : "",
    p.messages.join("; ").slice(0, 160),
  ]);
  return mdTable(["key", "part in the file", "status", "becomes", "notes"], rows);
}

function planData(plan: ImportPlan) {
  return {
    name: plan.name,
    source: plan.source,
    counts: plan.counts,
    warnings: plan.warnings,
    parts: plan.parts.map((p) => ({
      key: p.key,
      name: p.name,
      status: p.status,
      include: p.include,
      component_type: p.type ?? null,
      summary: p.summary,
      messages: p.messages,
      stage: p.stage ?? null,
    })),
  };
}

export function registerCadTools(define: Define, host: EngineHost): void {
  define(
    "oprocket_cad_naming_rules",
    {
      title: "CAD part naming rules",
      description: `Return the rules for naming parts in a CAD model (Onshape, Fusion, SolidWorks...) so that oprocket_import_cad can turn them into OpenRocket components: the PREFIX_Label convention (NC_ BT_ TR_ FIN_ TF_ IT_ TC_ CR_ BH_ EB_ LL_ RB_ MASS_ PC_ SC_ IGNORE_), the optional [key=value] hints (count, od, thickness, shape, mount, mass, ...), and the coordinate system / units of the files oprocket_export_cad writes. Read it before telling someone how to prepare a CAD model.`,
      inputSchema: z.strictObject({}),
      readOnly: true,
    },
    async () =>
      ok(CAD_RULES_MD, {
        prefixes: NAMING.PREFIXES.map((p) => ({ prefix: p.prefix, component_type: p.type, aliases: p.aliases, meaning: p.what })),
        hints: NAMING.HINTS.map((h) => ({ key: h.key, kind: h.kind, used_by: h.applies, meaning: h.what })),
        export_formats: Object.fromEntries(FORMATS.map((f) => [f, EXPORT_FORMATS[f].label])),
        import_formats: IMPORT_FORMATS,
        axes: AXES,
        units: "mm",
      })
  );

  define(
    "oprocket_export_cad",
    {
      title: "Export rocket to CAD",
      description: `Export an open rocket as CAD files for Onshape / Fusion / SolidWorks / FreeCAD / slicers.

Formats: "step" (default; AP214 solids, one named product per component: hollow tubes with wall thickness, true nose cone and transition profiles, fins with thickness, rings, bulkheads), "stl" (all parts in one file), "stl-parts" (one STL per part, into a folder), "dxf" / "svg" (flat profiles of fins, centering rings, bulkheads, engine blocks) and "csv" (parts table).
Units are millimetres; the nose tip is at the origin and the rocket lies along +X unless 'axis' says otherwise (the direction nose -> tail; use "-Z" for a nose-up model in a Z-up CAD). Part names follow oprocket_cad_naming_rules, so the STEP file can come back through oprocket_import_cad.

'path' is the output file (extension added when missing) or a folder (existing, or ending in / or \\; required for stl-parts). Existing files are only replaced with overwrite=true; bundled examples are never written to. Components without solid geometry (and why) are listed in 'skipped'.`,
      inputSchema: z.strictObject({
        rocket_id: z.string().min(1).describe("Rocket document id ('doc-1')."),
        path: z.string().min(1).describe("Output file path, or a folder for stl-parts / to use the default file name."),
        format: z.enum(FORMATS).default("step").describe("step | stl | stl-parts | dxf | svg | csv"),
        axis: z.enum(AXES as [CadAxis, ...CadAxis[]]).default("+X").describe("Direction from the nose tip to the tail in the CAD file (step/stl). Default +X."),
        overwrite: z.boolean().default(false).describe("Allow replacing existing files."),
        smooth: z.boolean().default(true).describe("STEP: true curved nose cone / transition surfaces; false = straight-sided facets."),
        internals: z.boolean().default(true).describe("Include parachutes, shock cords and mass components as simple solids."),
        instances: z.enum(["all", "first"]).default("all").describe("Clusters and patterns: every instance, or only the first."),
        structure: z.enum(["assembly", "flat"]).default("assembly").describe("STEP: one assembly with a product per component, or loose parts."),
      }),
      destructive: true,
      idempotent: true,
    },
    async ({ rocket_id, path: p, format, axis, overwrite, smooth, internals, instances, structure }, call) => {
      refuseDotDot(p, "output path");
      const view = await fetchRocket(call, rocket_id);
      const out = exportCad(view.tree as unknown as RocketNode, { format, axis, smooth, internals, instances, structure });
      if (!out.files.length || !out.parts.length) {
        throw new ToolError(`Nothing to export: ${out.warnings.join(" ") || "the design has no components with solid geometry."} Add a nose cone, body tubes and fins first.`);
      }
      const raw = p.trim().replace(/^"(.*)"$/, "$1");
      let target = path.resolve(raw);
      const isDir = /[\\/]$/.test(raw) || (fs.existsSync(target) && fs.statSync(target).isDirectory());
      const many = out.files.length > 1;
      if (many && !isDir && fs.existsSync(target)) throw new ToolError(`'${target}' is a file, but ${format} writes ${out.files.length} files: give a folder.`);
      const files: { path: string; data: string | Uint8Array }[] = [];
      if (isDir || many) {
        for (const f of out.files) files.push({ path: path.join(target, f.name), data: f.bytes ?? f.text ?? "" });
      } else {
        const ext = path.extname(target).toLowerCase();
        if (!ext) target += "." + EXPORT_EXT[format][0].slice(1);
        else if (!EXPORT_EXT[format].includes(ext)) throw new ToolError(`A ${format} export must end in ${EXPORT_EXT[format].join(" or ")} (got '${ext}').`);
        files.push({ path: target, data: out.files[0].text ?? out.files[0].bytes ?? "" });
      }
      for (const f of files) {
        if (isInsideExamples(f.path)) {
          throw new ToolError(`Refusing to write into the bundled examples directory (${examplesDir()}). Export somewhere else, e.g. your project folder.`);
        }
        assertPathAllowed(f.path, "write");
      }
      const clash = files.filter((f) => fs.existsSync(f.path));
      if (clash.length && !overwrite) {
        throw new ToolError(`${clash.length === 1 ? clash[0].path : `${clash.length} files (e.g. ${clash[0].path})`} already exist${clash.length === 1 ? "s" : ""}. Pass overwrite=true to replace, or choose a different path.`);
      }
      const written: { path: string; size_bytes: number }[] = [];
      for (const f of files) {
        fs.mkdirSync(path.dirname(f.path), { recursive: true });
        if (typeof f.data === "string") fs.writeFileSync(f.path, f.data, "utf8");
        else fs.writeFileSync(f.path, f.data);
        written.push({ path: f.path, size_bytes: fs.statSync(f.path).size });
      }
      const shown = out.parts.slice(0, 40);
      const text =
        `Exported "${out.rocketName}" (${rocket_id}) as ${format.toUpperCase()}: ${written.length === 1 ? written[0].path : `${written.length} files in ${path.dirname(written[0].path)}`} (${written.reduce((s, w) => s + w.size_bytes, 0)} bytes).\n` +
        `${out.parts.length} part(s), units mm, nose tip at the origin${format === "step" || format.startsWith("stl") ? `, rocket along ${axis}` : ""}.\n\n` +
        mdTable(["part name in the file", "OpenRocket component"], shown.map((x) => [x.name, x.type])) +
        (out.parts.length > shown.length ? `\n... and ${out.parts.length - shown.length} more (see structuredContent).` : "") +
        (out.warnings.length ? `\n\nWarnings:\n${out.warnings.map((w) => "- " + w).join("\n")}` : "") +
        (format === "step" ? `\n\nOnshape: Create (+) > Import > choose the file (leave "Import into" on Part Studio or Assembly; units are read from the file). Details: docs/CAD.md.` : "");
      return ok(text, {
        rocket_id,
        format,
        axis,
        units: "mm",
        files: written,
        parts: out.parts.map((x) => ({ name: x.name, component_type: x.type, component_id: x.componentId })),
        skipped: out.skipped,
        warnings: out.warnings,
      });
    }
  );

  define(
    "oprocket_import_cad",
    {
      title: "Import CAD file as rocket",
      description: `Create a new rocket from a CAD file: a STEP file (.step/.stp, e.g. exported from Onshape) or a parts table (.csv/.json, e.g. Onshape's parts list with dimension columns).

Every part is matched to an OpenRocket component by its NAME (prefixes NC_ BT_ TR_ FIN_ TF_ IT_ TC_ CR_ BH_ EB_ LL_ RB_ MASS_ PC_ SC_ IGNORE_ plus optional [key=value] hints; see oprocket_cad_naming_rules) and its dimensions are measured from the geometry. Unnamed or unrecognised parts are never dropped silently: they are listed with the reason (and what they look like). The axis (nose side), unit and origin of a STEP file are detected; override with axis / units / origin.

Use preview_only=true first to see how each part was recognised (key, status, component type, notes) without creating anything; fix names in the CAD model, or choose a type for a part with type_overrides {"<key>": "BT"} (or "IGNORE"), or set unmatched="mass" / "guess" to import parts without a prefix. Without preview_only the design is created and its rocket_id, summary and component tree are returned (assign a motor and run oprocket_stability next). Parts that stand beside the main axis (pods, strap-on boosters) are reported, not reconstructed.`,
      inputSchema: z.strictObject({
        path: z.string().min(1).describe("Absolute path to a .step/.stp/.csv/.json file."),
        preview_only: z.boolean().default(false).describe("Only analyse: list how every part is recognised, create nothing."),
        name: z.string().min(1).max(120).optional().describe("Name of the new rocket (default: from the file)."),
        axis: z.enum(["auto", ...AXES] as [string, ...string[]]).default("auto").describe("STEP: direction nose -> tail in the file; auto detects it."),
        units: z.enum(["auto", "mm", "cm", "m", "in", "ft"]).default("auto").describe("STEP: the file's length unit when it is wrong or missing. Parts table: the unit of bare numbers (auto = mm)."),
        origin: z.enum(["auto", "file"]).default("auto").describe("STEP: 'auto' puts the front of the first body part at x = 0; 'file' keeps the file's own coordinates."),
        unmatched: z.enum(["skip", "mass", "guess"]).default("skip").describe("Parts without a recognised prefix: skip (listed), import as mass components, or guess the type from the shape (STEP)."),
        type_overrides: z.record(z.string(), z.string()).optional().describe(`Choose the component type of parts by key (from a preview): {"p3": "BT", "p7": "IGNORE"}. Values: ${PREFIX_IDS.join(" ")}.`),
      }),
    },
    async ({ path: p, preview_only, name, axis, units, origin, unmatched, type_overrides }, call) => {
      const raw = p.trim().replace(/^"(.*)"$/, "$1");
      const abs = path.resolve(raw);
      const ext = path.extname(abs).toLowerCase();
      if (![...IMPORT_FORMATS.step, ...IMPORT_FORMATS.table].includes(ext)) {
        throw new ToolError(`Only ${[...IMPORT_FORMATS.step, ...IMPORT_FORMATS.table].join(", ")} files can be imported (got '${ext || "no extension"}'). Export from CAD as STEP.`);
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new ToolError(`File not found: ${abs}. Give an absolute path to the exported file.`);
      assertPathAllowed(abs, "read");
      const size = fs.statSync(abs).size;
      if (size > MAX_IMPORT_BYTES) throw new ToolError(`${abs} is ${(size / 1048576).toFixed(0)} MB; the limit is ${MAX_IMPORT_BYTES / 1048576} MB. Export only the rocket parts from CAD.`);
      const overrides: Record<string, string> = {};
      for (const [k, v] of Object.entries(type_overrides ?? {})) {
        const up = v.trim().toUpperCase();
        if (!PREFIX_IDS.includes(up)) throw new ToolError(`type_overrides['${k}'] = '${v}' is not a part type. Use one of: ${PREFIX_IDS.join(", ")}.`);
        overrides[k] = up;
      }
      const text = fs.readFileSync(abs, "utf8");
      const isStep = IMPORT_FORMATS.step.includes(ext);
      const plan = analyzeCad(
        { text, fileName: path.basename(abs), format: isStep ? "step" : "table" },
        {
          axis: axis as CadAxis | "auto",
          units: isStep ? units : "auto",
          lengthUnit: !isStep && units !== "auto" ? units : "mm",
          origin,
          unmatched: unmatched === "mass" ? "mass" : "skip",
          useGuesses: unmatched === "guess",
          typeOverrides: overrides,
          name,
        }
      );
      const c = plan.counts;
      const head =
        `${path.basename(abs)}: ${c.total} part(s), ${c.imported} will be imported` +
        (c.unmatched ? `, ${c.unmatched} not recognised` : "") +
        (c.ignored ? `, ${c.ignored} ignored` : "") +
        (c.errors ? `, ${c.errors} with problems` : "") +
        (isStep ? `. Unit ${plan.source.unit}, nose to tail ${plan.source.axis}${plan.source.axisDetected ? " (detected)" : ""}.` : ".");
      const warn = plan.warnings.length ? `\n\nWarnings:\n${plan.warnings.map((w) => "- " + w).join("\n")}` : "";
      if (preview_only) {
        return ok(
          `${head}\n\n${table(plan)}${warn}\n\nNothing was created. Call again without preview_only to build the rocket; use type_overrides {"<key>": "<PREFIX>"} for parts that were not recognised.`,
          { preview: true, ...planData(plan) }
        );
      }
      if (c.imported === 0) {
        throw new ToolError(`Nothing to import. ${head}\n\n${table(plan)}\n\nName the parts with prefixes (see oprocket_cad_naming_rules), or pass unmatched="mass" / "guess", or type_overrides.`);
      }
      const built = await buildDesign(plan, call, { name });
      host.lostState = false;
      const r = await fetchRocket(call, built.docId);
      const configs = await fetchConfigs(call, built.docId);
      const failed = built.failed.length ? `\n\nNot created:\n${built.failed.map((f) => `- ${f.name}: ${f.reason}`).join("\n")}` : "";
      const bw = built.warnings.length ? `\n\nBuild warnings:\n${built.warnings.map((w) => "- " + w).join("\n")}` : "";
      return ok(
        `Created "${r.tree.name}" as ${built.docId} from ${abs}: ${built.created.length} component(s).\n${head}\n\n${table(plan)}${warn}${bw}${failed}\n\n${summaryText(r.summary, configs)}\n\nComponent tree (ids in [brackets]; x = distance from nose tip):\n${treeText(r.tree)}`,
        { rocket_id: built.docId, created: built.created, failed: built.failed, build_warnings: built.warnings, plan: planData(plan), summary: summaryData(r.summary, configs) }
      );
    }
  );
}
