/**
 * Design features of OpenRocket's component / flight-configuration dialogs that go beyond plain property edits:
 * component presets (catalogue parts), freeform fin outlines, stage separation and motor ignition.
 *
 * Instance counts (launch lugs, rail buttons, rings, pods, boosters), cluster configuration (`cluster`) and comments
 * are plain properties: use oprocket_edit_component (`instanceCount`, `cluster`, `comment`).
 */
import * as z from "zod/v4";
import { ToolError } from "../errors.js";
import { compactNode, findNode, resolveComponent, shortId, type EngineProp, type Node, type RocketView } from "../model.js";
import { fetchConfigs, fetchRocket, summaryData, summaryText, type ConfigInfo } from "../rocket.js";
import { num, parseQuantity, q, QuantityError, short } from "../units.js";
import { mdTable, ok } from "../util.js";
import type { Define } from "./define.js";

const rocketId = z.string().min(1).describe("Rocket id from oprocket_new_rocket / oprocket_open_rocket (e.g. 'doc-1').");
const configId = z
  .string()
  .min(1)
  .optional()
  .describe("Flight configuration id (see oprocket_list_flight_configs). Default: the currently selected configuration.");

function qty(value: unknown, kind: "length" | "time", field: string): number {
  try {
    return parseQuantity(value, kind).si;
  } catch (e) {
    if (e instanceof QuantityError) throw new ToolError(`${field}: ${e.message}`);
    throw e;
  }
}

interface PresetEntry {
  presetId: string;
  manufacturer: string;
  partNo: string;
  description: string;
  type: string;
  legacy?: boolean;
  [k: string]: unknown;
}
interface PresetList {
  presets: PresetEntry[];
  totalMatches: number;
  presetType: string;
  manufacturers: string[];
  current: PresetEntry | null;
}

const DIM_KEYS = ["outerDiameter", "innerDiameter", "length", "diameter", "aftOuterDiameter", "foreOuterDiameter", "width", "thickness", "height", "mass"];
const dimText = (p: PresetEntry): string =>
  DIM_KEYS.filter((k) => typeof p[k] === "number")
    .map((k) => `${k}=${k === "mass" ? num((p[k] as number) * 1000) + " g" : num((p[k] as number) * 1000) + " mm"}`)
    .join(", ");

function presetData(p: PresetEntry) {
  const dims: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (["presetId", "manufacturer", "partNo", "description", "type", "legacy"].includes(k)) continue;
    dims[k] = typeof v === "number" && (/(Diameter|length|width|thickness|height|Height|Length)$/.test(k) || k === "diameter") ? q(v, "length") : v;
  }
  return { preset_id: p.presetId, manufacturer: p.manufacturer, part_no: p.partNo, description: p.description, type: p.type, legacy: p.legacy ?? false, properties: dims };
}

function changedProps(before: Node | undefined, after: Node): { property: string; before: unknown; after: unknown }[] {
  const b = new Map((before?.properties ?? []).map((p: EngineProp) => [p.name, p.value]));
  const out: { property: string; before: unknown; after: unknown }[] = [];
  for (const p of after.properties) {
    if (p.readOnly) continue;
    const old = b.get(p.name);
    if (typeof p.value === "number" && typeof old === "number" ? Math.abs(p.value - old) > 1e-12 * Math.max(1, Math.abs(old)) : p.value !== old) out.push({ property: p.name, before: old ?? null, after: p.value });
  }
  return out;
}

async function selectedConfig(call: Parameters<Parameters<Define>[2]>[1], rocket_id: string, config_id?: string): Promise<ConfigInfo> {
  const configs = await fetchConfigs(call, rocket_id);
  const cfg = config_id ? configs.find((c) => c.id === config_id) : (configs.find((c) => c.selected) ?? configs[0]);
  if (!cfg) {
    throw new ToolError(
      config_id
        ? `No flight configuration '${config_id}'. Available: ${configs.map((c) => `${c.id} (${c.name})`).join(", ")}.`
        : "This rocket has no flight configuration yet: assign a motor first (oprocket_assign_motor creates one)."
    );
  }
  return cfg;
}

export function registerFeatureTools(define: Define): void {
  // ------------------------------------------------------------------------------------------ presets
  define(
    "oprocket_list_presets",
    {
      title: "List catalogue parts (presets)",
      description: `List the manufacturer catalogue parts (OpenRocket "component presets") that fit a component: body tubes, nose cones, transitions, tube couplers, bulkheads, centering rings, engine blocks, launch lugs, rail buttons, parachutes, streamers. Inner tubes and tube fins use the body-tube catalogue.

Filter with query (all words must appear in manufacturer / part number / description, case-insensitive, e.g. "BT-60 18") and manufacturer. Each entry has a stable preset_id and its key dimensions (outer/inner diameter, length, ... in metres + friendly units). Apply one with oprocket_apply_preset.

Fin sets, stages, mass components etc. have no catalogue (error).`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: z.string().min(1).describe("Component to find parts for. Full id, unique id prefix or unique name."),
        query: z.string().optional().describe("Words that must all appear in manufacturer, part number or description, e.g. \"BT-80\" or \"ogive 2.6\"."),
        manufacturer: z.string().optional().describe("Manufacturer filter (substring, case-insensitive), e.g. \"Estes\"."),
        limit: z.number().int().min(1).max(100).default(15).describe("Maximum number of parts to return."),
        include_legacy: z.boolean().default(false).describe("Also list parts flagged legacy/discontinued in the OpenRocket database."),
      }),
      readOnly: true,
    },
    async ({ rocket_id, component_id, query, manufacturer, limit, include_legacy }, call) => {
      const r = await fetchRocket(call, rocket_id);
      const node = resolveComponent(r.tree, component_id, "component_id");
      const res = await call<PresetList>("component.presets", {
        docId: rocket_id,
        id: node.id,
        limit,
        includeLegacy: include_legacy,
        ...(query ? { query } : {}),
        ...(manufacturer ? { manufacturer } : {}),
      });
      const text =
        `${res.totalMatches} ${res.presetType} part(s) match for ${node.type} "${node.name}"; showing ${res.presets.length}.` +
        (res.current ? ` Currently based on: ${res.current.manufacturer} ${res.current.partNo}.` : " Not based on a catalogue part.") +
        (res.presets.length
          ? "\n" +
            mdTable(
              ["preset_id", "manufacturer", "part no", "description", "key dimensions"],
              res.presets.map((p) => [p.presetId, p.manufacturer, p.partNo, p.description, dimText(p)])
            ) +
            (res.totalMatches > res.presets.length ? `\n\nMore matches exist: narrow with query/manufacturer or raise limit.` : "") +
            `\n\nApply with oprocket_apply_preset (preset_id, or part_no [+ manufacturer]).`
          : `\nNo part matches. Manufacturers with ${res.presetType} parts: ${res.manufacturers.join(", ")}.`);
      return ok(text, {
        rocket_id,
        component: { id: node.id, type: node.type, name: node.name },
        preset_type: res.presetType,
        total_matches: res.totalMatches,
        count: res.presets.length,
        manufacturers: res.manufacturers,
        current: res.current ? { preset_id: res.current.presetId, manufacturer: res.current.manufacturer, part_no: res.current.partNo } : null,
        presets: res.presets.map(presetData),
      });
    }
  );

  define(
    "oprocket_apply_preset",
    {
      title: "Apply a catalogue part (preset)",
      description: `Make a component the manufacturer's part: loads the catalogue dimensions, material and mass exactly like OpenRocket's "Component preset" drop-down (e.g. a body tube becomes an Estes BT-60: diameter, wall, length, material). Give either preset_id (from oprocket_list_presets) or part_no (+ optional manufacturer; must identify exactly one part).

Afterwards editing the diameter etc. is still possible (OpenRocket then drops the catalogue link when you change a defining dimension). Returns what changed and the new stability.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: z.string().min(1).describe("Component to change. Full id, unique id prefix or unique name."),
        preset_id: z.string().min(8).optional().describe("preset_id from oprocket_list_presets."),
        part_no: z.string().min(1).optional().describe("Alternative to preset_id: the manufacturer's part number, e.g. \"BT-60, 30396\" or \"BNC-50K\" (case-insensitive; a unique prefix is accepted)."),
        manufacturer: z.string().optional().describe("With part_no: manufacturer, e.g. \"Estes\"."),
      }),
      idempotent: true,
    },
    async ({ rocket_id, component_id, preset_id, part_no, manufacturer }, call) => {
      if (!preset_id && !part_no) throw new ToolError("Give preset_id (from oprocket_list_presets) or part_no.");
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id, "component_id");
      let pid = preset_id;
      let label = preset_id ?? "";
      if (!pid) {
        const found = await call<PresetList>("component.presets", { docId: rocket_id, id: node.id, query: part_no, ...(manufacturer ? { manufacturer } : {}), limit: 200, includeLegacy: true });
        const want = part_no!.trim().toLowerCase();
        const exact = found.presets.filter((p) => p.partNo.toLowerCase() === want);
        const hits = exact.length ? exact : found.presets.filter((p) => p.partNo.toLowerCase().startsWith(want));
        if (hits.length === 0) throw new ToolError(`No ${found.presetType} part matches part_no '${part_no}'${manufacturer ? ` from ${manufacturer}` : ""}. Use oprocket_list_presets with a query to browse.`);
        if (hits.length > 1) {
          throw new ToolError(`part_no '${part_no}' is ambiguous (${hits.length} parts): ${hits.slice(0, 6).map((p) => `${p.manufacturer} ${p.partNo} [${p.presetId}]`).join("; ")}. Pass preset_id or a fuller part_no / manufacturer.`);
        }
        pid = hits[0].presetId;
        label = `${hits[0].manufacturer} ${hits[0].partNo}`;
      }
      const after = await call<RocketView & { id: string }>("component.applyPreset", { docId: rocket_id, id: node.id, presetId: pid });
      const afterNode = findNode(after.tree, node.id)!;
      const changes = changedProps(before.tree && findNode(before.tree, node.id), afterNode);
      const applied = (afterNode as unknown as { preset?: { manufacturer: string; partNo: string; presetId: string } }).preset;
      if (applied) label = `${applied.manufacturer} ${applied.partNo}`;
      const configs = await fetchConfigs(call, rocket_id);
      const text =
        `${node.type} "${node.name}" is now ${label}.\n` +
        (changes.length ? changes.map((c) => `- ${c.property}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`).join("\n") : "(no property values changed)") +
        `\n\n${summaryText(after.summary, configs)}`;
      return ok(text, {
        rocket_id,
        component: { id: node.id, type: node.type, name: afterNode.name },
        preset: applied ? { preset_id: applied.presetId, manufacturer: applied.manufacturer, part_no: applied.partNo } : null,
        changes,
        summary: summaryData(after.summary, configs),
        tree: compactNode(after.tree, true),
      });
    }
  );

  define(
    "oprocket_clear_preset",
    {
      title: "Forget the catalogue part link",
      description: "Detach a component from its catalogue part (preset) while keeping its current dimensions - the component becomes a free-form custom part.",
      inputSchema: z.strictObject({ rocket_id: rocketId, component_id: z.string().min(1).describe("Component to detach. Full id, unique id prefix or unique name.") }),
      idempotent: true,
    },
    async ({ rocket_id, component_id }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id, "component_id");
      await call<RocketView>("component.clearPreset", { docId: rocket_id, id: node.id });
      return ok(`${node.type} "${node.name}" is no longer linked to a catalogue part; dimensions unchanged.`, { rocket_id, component: { id: node.id, type: node.type, name: node.name }, preset: null });
    }
  );

  // ------------------------------------------------------------------------------------------ fins
  define(
    "oprocket_get_fin_points",
    {
      title: "Get fin outline points",
      description: `Return the outline of a fin set as points in metres in the fin's own frame: x runs along the root chord from the fin's leading root point (0,0) towards the tail, y is the distance out from the body surface. Works for every fin set; only freeform fin sets can be edited (convert with oprocket_convert_fin_to_freeform).`,
      inputSchema: z.strictObject({ rocket_id: rocketId, component_id: z.string().min(1).describe("A fin set (TrapezoidFinSet / EllipticalFinSet / FreeformFinSet). Full id, unique id prefix or unique name.") }),
      readOnly: true,
    },
    async ({ rocket_id, component_id }, call) => {
      const r = await fetchRocket(call, rocket_id);
      const node = resolveComponent(r.tree, component_id, "component_id");
      const res = await call<{ id: string; type: string; freeform: boolean; points: { x: number; y: number }[] }>("component.finPoints", { docId: rocket_id, id: node.id });
      const text =
        `${res.type} "${node.name}" outline (${res.points.length} points, ${res.freeform ? "editable freeform" : "parametric - convert to freeform to edit the points"}):\n` +
        mdTable(["#", "x (along root) mm", "y (span) mm"], res.points.map((p, i) => [i, num(p.x * 1000), num(p.y * 1000)]));
      return ok(text, { rocket_id, component_id: node.id, type: res.type, freeform: res.freeform, points: res.points.map((p) => ({ x: q(p.x, "length"), y: q(p.y, "length") })) });
    }
  );

  define(
    "oprocket_convert_fin_to_freeform",
    {
      title: "Convert a fin set to freeform",
      description: "Turn a trapezoidal or elliptical fin set into a freeform fin set with the same outline, position and fin count, so its outline points can be edited (oprocket_set_fin_points). Flight numbers do not change by the conversion itself.",
      inputSchema: z.strictObject({ rocket_id: rocketId, component_id: z.string().min(1).describe("Trapezoidal or elliptical fin set to convert. Full id, unique id prefix or unique name.") }),
    },
    async ({ rocket_id, component_id }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id, "component_id");
      const after = await call<RocketView & { id: string }>("component.convertToFreeform", { docId: rocket_id, id: node.id });
      const configs = await fetchConfigs(call, rocket_id);
      return ok(`${node.type} "${node.name}" converted to a FreeformFinSet (id ${shortId(after.id)}). Edit its outline with oprocket_set_fin_points.\n\n${summaryText(after.summary, configs)}`, {
        rocket_id,
        component_id: after.id,
        previous_type: node.type,
        summary: summaryData(after.summary, configs),
        tree: compactNode(after.tree, true),
      });
    }
  );

  define(
    "oprocket_set_fin_points",
    {
      title: "Set freeform fin outline",
      description: `Replace the outline of a FREEFORM fin set. points = list of [x, y] pairs (or {x, y}); numbers are metres, strings may carry units ("25 mm"). Frame: x along the root chord (first point is the origin, the last point is the root trailing edge and must be aft of it), y out from the body. At least 3 points; the outline must not cross itself. Invalid outlines are rejected and the fin is left untouched.

Example trapezoid, 100 mm root, 50 mm tip, 80 mm span, 50 mm sweep: [[0,0],[0.05,0.08],[0.1,0.08],[0.1,0]]. OpenRocket may adjust points that would lie inside the body: the stored result is returned.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: z.string().min(1).describe("A FreeformFinSet (use oprocket_convert_fin_to_freeform first for other fin types). Full id, unique id prefix or unique name."),
        points: z
          .array(z.union([z.tuple([z.union([z.number(), z.string()]), z.union([z.number(), z.string()])]), z.strictObject({ x: z.union([z.number(), z.string()]), y: z.union([z.number(), z.string()]) })]))
          .min(3)
          .max(200)
          .describe("Outline points [x, y] (or {x, y}) in order from the root leading edge around the fin to the root trailing edge. Metres, or strings with units."),
      }),
      idempotent: true,
    },
    async ({ rocket_id, component_id, points }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id, "component_id");
      const pts = points.map((p, i) => {
        const [x, y] = Array.isArray(p) ? p : [p.x, p.y];
        return { x: qty(x, "length", `points[${i}].x`), y: qty(y, "length", `points[${i}].y`) };
      });
      const after = await call<RocketView & { id: string; points: { x: number; y: number }[] }>("component.setFinPoints", { docId: rocket_id, id: node.id, points: pts });
      const configs = await fetchConfigs(call, rocket_id);
      return ok(`Fin outline of "${node.name}" updated (${after.points.length} points).\n\n${summaryText(after.summary, configs)}`, {
        rocket_id,
        component_id: node.id,
        points: after.points.map((p) => ({ x: q(p.x, "length"), y: q(p.y, "length") })),
        summary: summaryData(after.summary, configs),
        tree: compactNode(after.tree, true),
      });
    }
  );

  // ------------------------------------------------------------------------------------------ staging / ignition
  define(
    "oprocket_set_stage_separation",
    {
      title: "Set stage separation",
      description: `Choose when an upper stage (or booster) separates in a flight configuration, like OpenRocket's "Stage separation" dialog. stage_id is the stage that separates (the 2nd stage and up; a booster is its own stage). event is one of UPPER_IGNITION (when the stage above ignites), EJECTION (ejection charge of this stage), BURNOUT, LAUNCH, IGNITION, APOGEE, ALTITUDE_ASCENDING, ALTITUDE_DESCENDING (use altitude), NEVER; delay adds seconds after the event. Only the given fields change. The configuration's other stages and the other configurations are untouched.

Use oprocket_list_flight_configs to see the current events of every stage.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        stage_id: z.string().min(1).describe("The stage that separates (AxialStage / ParallelStage above the first). Full id, unique id prefix or unique name, e.g. \"Booster\"."),
        event: z.string().optional().describe("UPPER_IGNITION | EJECTION | BURNOUT | LAUNCH | IGNITION | APOGEE | ALTITUDE_ASCENDING | ALTITUDE_DESCENDING | NEVER (case-insensitive)."),
        delay: z.union([z.number().min(0), z.string()]).optional().describe("Seconds after the event (number, or \"0.5 s\"). NEVER forces 0."),
        altitude: z.union([z.number(), z.string()]).optional().describe("Altitude for the ALTITUDE_* events: metres or e.g. \"300 m\", \"1000 ft\" (above ground)."),
        config_id: configId,
      }),
      idempotent: true,
    },
    async ({ rocket_id, stage_id, event, delay, altitude, config_id }, call) => {
      if (event === undefined && delay === undefined && altitude === undefined) throw new ToolError("Give event, delay and/or altitude.");
      const r = await fetchRocket(call, rocket_id);
      const stage = resolveComponent(r.tree, stage_id, "stage_id");
      const cfg = await selectedConfig(call, rocket_id, config_id);
      const params: Record<string, unknown> = { docId: rocket_id, configId: cfg.id, stageId: stage.id };
      if (event !== undefined) params.event = event.trim().toUpperCase().replace(/[\s-]+/g, "_");
      if (delay !== undefined) params.delay = qty(delay, "time", "delay");
      if (altitude !== undefined) params.altitude = qty(altitude, "length", "altitude");
      const res = await call<RocketView & { config: ConfigInfo }>("config.setSeparation", params);
      const sep = res.config.separations?.find((s) => s.stageId === stage.id);
      const configs = await fetchConfigs(call, rocket_id);
      const text =
        `Stage "${stage.name}" separates at ${sep?.event}${sep && sep.delay > 0 ? ` + ${num(sep.delay)} s` : ""}${sep && /ALTITUDE/.test(sep.event) ? ` (${short(sep.altitude, "length")})` : ""} in flight config ${res.config.name || res.config.id}.`;
      return ok(text, {
        rocket_id,
        config_id: res.config.id,
        separation: sep ? { stage_id: sep.stageId, stage_name: sep.stageName, stage_number: sep.stageNumber, event: sep.event, delay_s: sep.delay, altitude: q(sep.altitude, "length") } : null,
        summary: summaryData(res.summary, configs),
      });
    }
  );

  define(
    "oprocket_set_motor_ignition",
    {
      title: "Set motor ignition",
      description: `Choose when the motor in a mount ignites in a flight configuration, like OpenRocket's "Ignition" dialog. event: AUTOMATIC (launch for the first stage, upper stage ejection otherwise), LAUNCH, EJECTION_CHARGE (of the stage below), BURNOUT (of the stage below), NEVER; delay adds seconds after the event. The assigned motor and its ejection delay are kept. A motor must already be assigned there (oprocket_assign_motor).`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        mount_id: z.string().min(1).describe("BodyTube/InnerTube id (prefix or unique name also accepted) that holds the motor."),
        event: z.string().optional().describe("AUTOMATIC | LAUNCH | EJECTION_CHARGE | BURNOUT | NEVER (case-insensitive)."),
        delay: z.union([z.number().min(0), z.string()]).optional().describe("Seconds after the event (number, or \"0.5 s\")."),
        config_id: configId,
      }),
      idempotent: true,
    },
    async ({ rocket_id, mount_id, event, delay, config_id }, call) => {
      if (event === undefined && delay === undefined) throw new ToolError("Give event and/or delay.");
      const r = await fetchRocket(call, rocket_id);
      const mount = resolveComponent(r.tree, mount_id, "mount_id");
      const params: Record<string, unknown> = { docId: rocket_id, mountId: mount.id };
      if (config_id) params.configId = config_id;
      if (event !== undefined) params.event = event.trim().toUpperCase().replace(/[\s-]+/g, "_");
      if (delay !== undefined) params.delay = qty(delay, "time", "delay");
      const res = await call<RocketView & { config: ConfigInfo }>("motors.setIgnition", params);
      const m = res.config.motors.find((x) => x.mountComponentId === mount.id);
      const configs = await fetchConfigs(call, rocket_id);
      return ok(`Motor ${m?.motor} in "${mount.name}" ignites at ${m?.ignitionEvent}${m && m.ignitionDelay > 0 ? ` + ${num(m.ignitionDelay)} s` : ""} (flight config ${res.config.name || res.config.id}).`, {
        rocket_id,
        config_id: res.config.id,
        ignition: m ? { mount_id: m.mountComponentId, motor: m.motor, event: m.ignitionEvent, delay_s: m.ignitionDelay } : null,
        summary: summaryData(res.summary, configs),
      });
    }
  );
}
