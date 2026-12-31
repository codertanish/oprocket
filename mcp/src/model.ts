/**
 * Shapes returned by the engine plus helpers that turn them into compact, unit-friendly views for agents.
 */
import { ToolError } from "./errors.js";
import { describe, num, q, short, type Kind, type Q } from "./units.js";

export interface EngineProp {
  name: string;
  label: string;
  kind: "number" | "int" | "boolean" | "string" | "enum";
  value: number | string | boolean | null;
  readOnly: boolean;
  quantity?: string;
  options?: string[];
}

export interface Node {
  id: string;
  type: string;
  typeLabel: string;
  name: string;
  absX?: number;
  length?: number;
  mass?: number;
  totalMass?: number;
  massOverridden?: boolean;
  motorMount?: boolean;
  instances?: { x: number; y: number; z: number; dx?: number; dy?: number; dz?: number }[];
  preset?: { presetId: string; manufacturer: string; partNo: string; description?: string; type?: string } | null;
  geometry?: { kind: string; [k: string]: unknown };
  properties: EngineProp[];
  children: Node[];
}

export interface Summary {
  name: string;
  configId: string;
  length: number;
  referenceLength: number;
  maxDiameter: number;
  stageCount: number;
  launchMass: number;
  burnoutMass: number;
  structureMass: number;
  launchCgX: number;
  burnoutCgX: number;
  hasMotors: boolean;
  cpX: number;
  stabilityCalibers: number;
  stabilityCalibersBurnout: number;
  warnings: string[];
  error?: string;
}

export interface RocketView {
  docId: string;
  tree: Node;
  summary: Summary;
}

export interface StabilityResult {
  mach: number;
  aoaDeg: number;
  referenceLength: number;
  cpX: number;
  cnAlpha: number;
  launchCgX: number;
  burnoutCgX: number;
  launchMass: number;
  burnoutMass: number;
  marginCalibers: number;
  marginCalibersBurnout: number;
  marginPercentLength: number;
  components: { id: string; name: string; cpX: number; cnAlpha: number; cd: number }[];
  warnings: string[];
}

// ------------------------------------------------------------------------------------------------
// Quantities of properties
// ------------------------------------------------------------------------------------------------

const ENGINE_KINDS: Record<string, Kind> = {
  length: "length",
  mass: "mass",
  angle: "angle",
  density: "density",
  inertia: "inertia",
  time: "time",
  area: "area",
  temperature: "temperature",
  pressure: "pressure",
  velocity: "velocity",
};

/** Simulation options that the engine takes in DEGREES (not radians); bare numbers are degrees. */
export const DEGREE_OPTIONS = new Set(["launchLatitude", "launchLongitude"]);

export function quantityOf(p: Pick<EngineProp, "name" | "quantity" | "kind">): Kind | undefined {
  if (p.kind !== "number") return undefined;
  return p.quantity ? ENGINE_KINDS[p.quantity] : undefined;
}

/** Value of a property as { value, unit, display } (SI + friendly) when it has a physical dimension. */
export function propValue(p: EngineProp): Q | number | string | boolean | null {
  const k = quantityOf(p);
  if (k && typeof p.value === "number") return q(p.value, k);
  return p.value;
}

export function propText(p: EngineProp): string {
  const k = quantityOf(p);
  if (k && typeof p.value === "number") return describe(p.value, k);
  if (typeof p.value === "number") return p.kind === "int" ? String(p.value) : num(p.value, 6);
  return String(p.value);
}

/** Display noise that agents almost never need; listed only with show_all. */
const HIDDEN = new Set([
  "debugName",
  "bypassComponentChangeEvent",
  "displayOrder_back",
  "displayOrder_side",
  "lineStyle",
  "visible",
  "aerodynamic",
  "after",
  "massive",
  "axisymmetric",
  "presetType",
  "configurationCount",
  "subcomponentsOverriddenCD",
  "subcomponentsOverriddenCG",
  "subcomponentsOverriddenMass",
  "longitudinalInertia",
  "longitudinalUnitInertia",
  "rotationalInertia",
  "rotationalUnitInertia",
  "sectionMass",
  "axialFront",
]);

export const isNoisyProp = (name: string): boolean => HIDDEN.has(name);

export function listableProps(n: Node, showAll: boolean): EngineProp[] {
  return n.properties.filter((p) => showAll || (!p.readOnly && !HIDDEN.has(p.name)));
}

export function propsOf(n: Node): Map<string, EngineProp> {
  return new Map(n.properties.map((p) => [p.name, p]));
}

// ------------------------------------------------------------------------------------------------
// Tree navigation
// ------------------------------------------------------------------------------------------------

export function walk(n: Node, fn: (n: Node, parent: Node | null) => void, parent: Node | null = null): void {
  fn(n, parent);
  for (const c of n.children) walk(c, fn, n);
}

export function flatten(tree: Node): { node: Node; parent: Node | null }[] {
  const out: { node: Node; parent: Node | null }[] = [];
  walk(tree, (node, parent) => out.push({ node, parent }));
  return out;
}

export function findNode(tree: Node, id: string): Node | undefined {
  let hit: Node | undefined;
  walk(tree, (n) => {
    if (n.id === id) hit = n;
  });
  return hit;
}

export function parentOf(tree: Node, id: string): Node | null {
  let hit: Node | null = null;
  walk(tree, (n, p) => {
    if (n.id === id) hit = p;
  });
  return hit;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * Resolve a component reference to a node. Accepts the full id, a unique id prefix (>= 4 chars, e.g. the 8-char
 * ids shown in text output), or a unique (case-insensitive) component name.
 */
export function resolveComponent(tree: Node, ref: string, what = "component_id"): Node {
  const r = ref.trim();
  const all = flatten(tree).map((x) => x.node);
  const exact = all.find((n) => n.id === r);
  if (exact) return exact;
  if (r.length >= 4) {
    const pre = all.filter((n) => n.id.startsWith(r.toLowerCase()));
    if (pre.length === 1) return pre[0];
    if (pre.length > 1) throw new ToolError(`${what} '${ref}' is ambiguous (matches ${pre.length} ids). Use a longer id prefix.`);
  }
  const byName = all.filter((n) => n.name.toLowerCase() === r.toLowerCase());
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new ToolError(
      `${what} '${ref}' matches ${byName.length} components by name (${byName
        .map((n) => `${n.type} ${shortId(n.id)}`)
        .join(", ")}). Use the id instead.`
    );
  }
  const listing = all
    .slice(0, 40)
    .map((n) => `${n.type} "${n.name}" (${shortId(n.id)})`)
    .join("; ");
  throw new ToolError(
    `No component matches ${what} '${ref}'. Components in this rocket: ${listing}. Use oprocket_get_rocket to see the full tree.`
  );
}

// ------------------------------------------------------------------------------------------------
// Key dimensions
// ------------------------------------------------------------------------------------------------

type DimSpec = { prop: string; label: string; asDiameter?: boolean };

const KEY_DIMS: Record<string, DimSpec[]> = {
  NoseCone: [
    { prop: "shapeType", label: "shape" },
    { prop: "length", label: "length" },
    { prop: "aftRadius", label: "base Ø", asDiameter: true },
    { prop: "thickness", label: "wall" },
  ],
  BodyTube: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "Ø", asDiameter: true },
    { prop: "thickness", label: "wall" },
    { prop: "motorMount", label: "motor mount" },
  ],
  Transition: [
    { prop: "length", label: "length" },
    { prop: "foreRadius", label: "fore Ø", asDiameter: true },
    { prop: "aftRadius", label: "aft Ø", asDiameter: true },
    { prop: "shapeType", label: "shape" },
  ],
  TrapezoidFinSet: [
    { prop: "finCount", label: "fins" },
    { prop: "rootChord", label: "root chord" },
    { prop: "tipChord", label: "tip chord" },
    { prop: "height", label: "span" },
    { prop: "sweep", label: "sweep" },
    { prop: "thickness", label: "thickness" },
  ],
  EllipticalFinSet: [
    { prop: "finCount", label: "fins" },
    { prop: "length", label: "root chord" },
    { prop: "height", label: "span" },
    { prop: "thickness", label: "thickness" },
  ],
  FreeformFinSet: [
    { prop: "finCount", label: "fins" },
    { prop: "thickness", label: "thickness" },
  ],
  TubeFinSet: [
    { prop: "finCount", label: "tubes" },
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "Ø", asDiameter: true },
  ],
  LaunchLug: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "Ø", asDiameter: true },
  ],
  RailButton: [
    { prop: "outerDiameter", label: "Ø" },
    { prop: "totalHeight", label: "height" },
  ],
  InnerTube: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
    { prop: "innerRadius", label: "inner Ø", asDiameter: true },
    { prop: "motorMount", label: "motor mount" },
  ],
  TubeCoupler: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
  ],
  CenteringRing: [
    { prop: "length", label: "thickness" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
    { prop: "innerRadius", label: "inner Ø", asDiameter: true },
  ],
  Bulkhead: [
    { prop: "length", label: "thickness" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
  ],
  EngineBlock: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
    { prop: "innerRadius", label: "inner Ø", asDiameter: true },
  ],
  Parachute: [
    { prop: "diameter", label: "Ø" },
    { prop: "lineCount", label: "lines" },
    { prop: "cD", label: "CD" },
  ],
  Streamer: [
    { prop: "stripLength", label: "length" },
    { prop: "stripWidth", label: "width" },
  ],
  ShockCord: [{ prop: "cordLength", label: "cord length" }],
  MassComponent: [
    { prop: "componentMass", label: "mass" },
    { prop: "length", label: "length" },
    { prop: "massComponentType", label: "kind" },
  ],
  Sleeve: [
    { prop: "length", label: "length" },
    { prop: "outerRadius", label: "outer Ø", asDiameter: true },
  ],
  ParallelStage: [
    { prop: "radiusMethod", label: "radius method" },
    { prop: "radiusOffset", label: "radius offset" },
  ],
  PodSet: [
    { prop: "radiusMethod", label: "radius method" },
    { prop: "radiusOffset", label: "radius offset" },
  ],
};

export interface Dim {
  label: string;
  value: Q | number | string | boolean | null;
  text: string;
}

export function keyDims(n: Node): Dim[] {
  const spec = KEY_DIMS[n.type] ?? [{ prop: "length", label: "length" }];
  const props = propsOf(n);
  const out: Dim[] = [];
  for (const s of spec) {
    const p = props.get(s.prop);
    if (!p || p.value === null) continue;
    const kind = quantityOf(p);
    if (kind && typeof p.value === "number") {
      const si = s.asDiameter ? p.value * 2 : p.value;
      out.push({ label: s.label, value: q(si, kind), text: `${s.label} ${short(si, kind)}` });
    } else if (p.kind === "boolean") {
      if (p.value) out.push({ label: s.label, value: p.value, text: s.label });
    } else if (typeof p.value === "number") {
      out.push({ label: s.label, value: p.value, text: `${s.label} ${num(p.value)}` });
    } else {
      out.push({ label: s.label, value: p.value, text: `${s.label} ${String(p.value)}` });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Views
// ------------------------------------------------------------------------------------------------

export interface CompactNode {
  id: string;
  type: string;
  name: string;
  x?: Q;
  length?: Q;
  mass?: Q;
  instances?: number;
  /** catalogue part this component is based on (OpenRocket "preset") */
  preset?: string;
  dims: Record<string, Dim["value"]>;
  children: CompactNode[];
}

export function compactNode(n: Node, isRoot = false): CompactNode {
  const dims: Record<string, Dim["value"]> = {};
  for (const d of keyDims(n)) dims[d.label] = d.value;
  const out: CompactNode = {
    id: n.id,
    type: n.type,
    name: n.name,
    dims,
    children: n.children.map((c) => compactNode(c)),
  };
  if (!isRoot && n.type !== "AxialStage" && typeof n.absX === "number") out.x = q(n.absX, "length");
  if (typeof n.length === "number" && n.length > 0) out.length = q(n.length, "length");
  if (typeof n.mass === "number" && n.mass > 0) out.mass = q(n.mass, "mass");
  if (n.instances && n.instances.length > 1) out.instances = n.instances.length;
  if (n.preset) out.preset = `${n.preset.manufacturer} ${n.preset.partNo}`;
  return out;
}

/** Indented text tree: `NoseCone "Nose cone" [f742413d] @0 mm: shape OGIVE, length 100 mm, base Ø 25 mm, 13.16 g`. */
export function treeText(n: Node, depth = 0, highlightId?: string): string {
  const pad = "  ".repeat(depth);
  const parts: string[] = [];
  if (depth > 0 && n.type !== "AxialStage" && typeof n.absX === "number") parts.push(`@${short(n.absX, "length")}`);
  const dims = keyDims(n).map((d) => d.text);
  let head = `${pad}${n.type} "${n.name}" [${shortId(n.id)}]`;
  if (highlightId && n.id === highlightId) head += " <--";
  if (n.type === "Rocket") head = `${pad}Rocket "${n.name}" [${shortId(n.id)}]`;
  const detail = [...parts, ...dims];
  if (typeof n.mass === "number" && n.mass > 0) detail.push(short(n.mass, "mass"));
  if (n.instances && n.instances.length > 1) detail.push(`×${n.instances.length} instances`);
  if (n.preset) detail.push(`part ${n.preset.manufacturer} ${n.preset.partNo}`);
  const line = detail.length ? `${head}: ${detail.join(", ")}` : head;
  return [line, ...n.children.map((c) => treeText(c, depth + 1, highlightId))].join("\n");
}

// ------------------------------------------------------------------------------------------------
// Stability verdict
// ------------------------------------------------------------------------------------------------

export type Verdict = "unstable" | "ok" | "overstable";

export function verdictOf(cal: number): Verdict {
  if (cal < 1) return "unstable";
  if (cal <= 2) return "ok";
  return "overstable";
}

export function verdictText(cal: number, hasMotors = true): string {
  const c = num(cal, 3);
  let t: string;
  if (cal < 0) {
    t = `UNSTABLE: ${c} calibers. The centre of pressure is AHEAD of the centre of gravity, so the rocket will tumble. Add fin area / span, move fins aft, or add nose weight.`;
  } else if (cal < 1) {
    t = `UNSTABLE/marginal: ${c} calibers (< 1). Rule of thumb is >= 1 caliber. Enlarge or move fins aft, or add nose weight.`;
  } else if (cal <= 2) {
    t = `OK (good): ${c} calibers, inside the usual 1-2 caliber target.`;
  } else {
    t = `OVERSTABLE: ${c} calibers (> 2). Stable, but expect strong weathercocking into the wind and lower apogee in wind. Consider smaller fins or more mass aft.`;
  }
  if (!hasMotors) t += " NOTE: no motor is loaded, so CG is the empty-rocket CG; add a motor (oprocket_assign_motor) and re-check, it usually lowers the margin.";
  return t;
}
