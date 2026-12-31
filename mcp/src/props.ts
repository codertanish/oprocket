/**
 * Validation + unit conversion of property edits, done BEFORE anything reaches the engine so that a bad
 * value never leaves a component half-edited, and so that every error says how to fix the call.
 */
import { ToolError } from "./errors.js";
import { DEGREE_OPTIONS, isNoisyProp, quantityOf, type EngineProp } from "./model.js";
import { num, parseQuantity, RAD2DEG, QuantityError, type Kind } from "./units.js";

export type PropValue = number | string | boolean;

export interface PlannedEdit {
  /** name the engine understands */
  name: string;
  /** SI value (degrees for DEGREE_OPTIONS) / canonical enum constant / boolean / string */
  value: PropValue;
  prop: EngineProp;
  /** engine value = caller value * scale (0.5 when a diameter alias was used for a radius) */
  scale: number;
  /** what the caller wrote */
  requested: unknown;
  /** explanation when we interpreted the input (alias, unit conversion) */
  note?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function distance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

function suggest(key: string, props: EngineProp[]): string[] {
  const k = norm(key);
  return props
    .map((p) => ({ p, d: norm(p.name).includes(k) || k.includes(norm(p.name)) ? 0 : distance(k, norm(p.name)) }))
    .filter((x) => x.d <= Math.max(2, Math.floor(k.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 4)
    .map((x) => x.p.name);
}

function findProp(key: string, props: EngineProp[], owner: string): { prop: EngineProp; scale: number; alias?: string } {
  const exact = props.find((p) => p.name === key);
  if (exact) return { prop: exact, scale: 1 };
  const k = norm(key);
  const byNorm = props.filter((p) => norm(p.name) === k);
  if (byNorm.length === 1) return { prop: byNorm[0], scale: 1, alias: `'${key}' -> '${byNorm[0].name}'` };
  // convenience: "<x>Diameter" (or "diameter") edits the real "<x>Radius" property, halving the value
  if (k.endsWith("diameter")) {
    const rk = k.slice(0, -"diameter".length) + "radius";
    const r = props.filter((p) => norm(p.name) === rk);
    if (r.length === 1) return { prop: r[0], scale: 0.5, alias: `'${key}' -> '${r[0].name}' (radius = diameter / 2)` };
  }
  const editable = props.filter((p) => !p.readOnly && !isNoisyProp(p.name)).map((p) => p.name);
  const sug = suggest(key, props);
  throw new ToolError(
    `Unknown property '${key}' on ${owner}.${sug.length ? ` Did you mean: ${sug.join(", ")}?` : ""} ` +
      `Editable properties: ${editable.join(", ")}. ('<x>Diameter' is accepted for any '<x>Radius' property.)`
  );
}

function coerceBoolean(raw: unknown, name: string): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number" && (raw === 0 || raw === 1)) return raw === 1;
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (["true", "yes", "on", "1"].includes(s)) return true;
    if (["false", "no", "off", "0"].includes(s)) return false;
  }
  throw new ToolError(`Property '${name}' is a boolean: use true or false (got ${JSON.stringify(raw)}).`);
}

function coerceEnum(raw: unknown, p: EngineProp): string {
  const opts = p.options ?? [];
  const s = String(raw);
  const exact = opts.find((o) => o === s);
  if (exact) return exact;
  const ns = norm(s);
  const ci = opts.filter((o) => norm(o) === ns);
  if (ci.length === 1) return ci[0];
  const pre = ns ? opts.filter((o) => norm(o).startsWith(ns)) : [];
  if (pre.length === 1) return pre[0];
  throw new ToolError(`'${s}' is not a valid value for '${p.name}'. Valid values: ${opts.join(", ")}.`);
}

export function coerceValue(p: EngineProp, raw: unknown, scale = 1): { value: PropValue; note?: string } {
  switch (p.kind) {
    case "boolean":
      return { value: coerceBoolean(raw, p.name) };
    case "enum":
      return { value: coerceEnum(raw, p) };
    case "string":
      if (typeof raw !== "string") return { value: String(raw) };
      return { value: raw };
    case "int": {
      let v: number;
      if (typeof raw === "number") v = raw;
      else if (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))) v = Number(raw);
      else throw new ToolError(`Property '${p.name}' must be an integer (got ${JSON.stringify(raw)}).`);
      if (!Number.isInteger(v)) throw new ToolError(`Property '${p.name}' must be a whole number (got ${v}).`);
      return { value: v };
    }
    case "number": {
      if (typeof raw === "boolean" || raw === null || raw === undefined) {
        throw new ToolError(`Property '${p.name}' is numeric: give a number (SI) or a string with a unit like "25 mm" (got ${JSON.stringify(raw)}).`);
      }
      const kind: Kind | undefined = quantityOf(p);
      let parsed;
      try {
        parsed = parseQuantity(raw, kind);
      } catch (e) {
        if (e instanceof QuantityError) throw new ToolError(`Property '${p.name}': ${e.message}`);
        throw e;
      }
      let si = parsed.si * scale;
      let note: string | undefined;
      if (DEGREE_OPTIONS.has(p.name)) {
        // engine stores these in degrees
        if (parsed.kind === "angle") {
          si = (parsed.si * RAD2DEG) * scale;
          note = `${String(raw)} -> ${num(si)}° (this option is stored in degrees)`;
        }
        return { value: si, note };
      }
      if (parsed.unit) note = `${String(raw)} -> ${num(si, 6)} ${kind ? "(SI)" : ""}`.trim();
      return { value: si, note };
    }
  }
}

/** Validate `given` against `props`; throws a ToolError naming every problem before anything is sent. */
export function planEdits(props: EngineProp[], given: Record<string, unknown>, owner: string): PlannedEdit[] {
  const plans: PlannedEdit[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [key, raw] of Object.entries(given)) {
    try {
      const { prop, scale, alias } = findProp(key, props, owner);
      if (prop.readOnly) {
        throw new ToolError(
          `Property '${prop.name}' on ${owner} is read-only (derived from other values). ` +
            `Editable properties: ${props.filter((p) => !p.readOnly && !isNoisyProp(p.name)).map((p) => p.name).join(", ")}.`
        );
      }
      if (seen.has(prop.name)) throw new ToolError(`Property '${prop.name}' was given twice (via '${key}').`);
      seen.add(prop.name);
      const { value, note } = coerceValue(prop, raw, scale);
      plans.push({ name: prop.name, value, prop, scale, requested: raw, note: [alias, note].filter(Boolean).join("; ") || undefined });
    } catch (e) {
      if (e instanceof ToolError) errors.push(e.message);
      else throw e;
    }
  }
  if (errors.length) {
    throw new ToolError(
      (errors.length > 1 ? `${errors.length} problems; nothing was changed:\n- ` : "") + errors.join("\n- ") +
        (errors.length === 1 ? " (Nothing was changed.)" : "")
    );
  }
  return plans;
}

export function nearlyEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return a === b;
}
