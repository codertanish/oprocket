/**
 * Shared rocket-level helpers: fetching the design, summary rendering, path resolution.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Call } from "./engine.js";
import { ToolError } from "./errors.js";
import { type RocketView, type Summary, verdictOf, verdictText } from "./model.js";
import { describe, q, short } from "./units.js";

export interface ConfigInfo {
  id: string;
  name: string;
  hasMotors: boolean;
  selected: boolean;
  motors: {
    mountComponentId: string;
    mountName: string;
    motor: string;
    delay: number | null;
    plugged?: boolean;
    motorCount?: number;
    ignitionEvent: string;
    ignitionDelay: number;
    ignitionOverridden?: boolean;
  }[];
  separations?: { stageId: string; stageName: string; stageNumber: number; parallel?: boolean; event: string; delay: number; altitude: number }[];
}

export async function fetchRocket(call: Call, docId: string): Promise<RocketView> {
  return call<RocketView>("rocket.get", { docId });
}

export async function fetchConfigs(call: Call, docId: string): Promise<ConfigInfo[]> {
  const r = await call<{ configs: ConfigInfo[] }>("config.list", { docId });
  return r.configs;
}

export function motorLabel(m: ConfigInfo["motors"][number]): string {
  const d = m.delay !== null && Number.isFinite(m.delay) ? ` (delay ${m.delay} s)` : " (plugged, no ejection)";
  const ig = m.ignitionEvent && (m.ignitionEvent !== "AUTOMATIC" || m.ignitionDelay > 0) ? `, ignites ${m.ignitionEvent}${m.ignitionDelay > 0 ? " +" + m.ignitionDelay + " s" : ""}` : "";
  return `${m.motor}${d}${ig} in "${m.mountName}"`;
}

export function summaryData(s: Summary, configs: ConfigInfo[]) {
  const cfg = configs.find((c) => c.id === s.configId);
  return {
    name: s.name,
    flight_config: { id: s.configId, name: cfg?.name ?? null, motors: cfg?.motors ?? [] },
    length: q(s.length, "length"),
    max_diameter: q(s.maxDiameter, "length"),
    reference_length: q(s.referenceLength, "length"),
    stage_count: s.stageCount,
    mass: { launch: q(s.launchMass, "mass"), burnout: q(s.burnoutMass, "mass"), structure: q(s.structureMass, "mass") },
    cg_x_from_nose: { launch: q(s.launchCgX, "length"), burnout: q(s.burnoutCgX, "length") },
    cp_x_from_nose: q(s.cpX, "length"),
    stability: {
      conditions: "Mach 0.3, AOA 0 (OpenRocket GUI default); use oprocket_stability for other conditions",
      calibers_launch: s.stabilityCalibers,
      calibers_burnout: s.stabilityCalibersBurnout,
      verdict: verdictOf(s.stabilityCalibers),
    },
    has_motors: s.hasMotors,
    warnings: s.warnings ?? [],
  };
}

export function summaryText(s: Summary, configs: ConfigInfo[]): string {
  const cfg = configs.find((c) => c.id === s.configId);
  const lines: string[] = [];
  lines.push(`**${s.name}**: length ${describe(s.length, "length")}, max Ø ${describe(s.maxDiameter, "length")}, ${s.stageCount} stage(s)`);
  lines.push(
    `Mass: launch ${describe(s.launchMass, "mass")}${s.hasMotors ? " (with motors)" : " (NO motors)"}, burnout ${describe(s.burnoutMass, "mass")}, structure ${describe(s.structureMass, "mass")}`
  );
  lines.push(
    `CG (from nose tip): ${short(s.launchCgX, "length")} launch / ${short(s.burnoutCgX, "length")} burnout. CP: ${short(s.cpX, "length")}.`
  );
  if (s.length > 0) {
    lines.push(`Stability (Mach 0.3, AOA 0): ${verdictText(s.stabilityCalibers, s.hasMotors)}`);
    lines.push(`  at burnout: ${s.stabilityCalibersBurnout.toFixed(2)} calibers (1 caliber = ${short(s.referenceLength, "length")} reference diameter)`);
  }
  if (cfg) {
    lines.push(
      `Flight config: ${cfg.name || cfg.id}${cfg.motors.length ? " - motors: " + cfg.motors.map(motorLabel).join("; ") : " - no motors assigned"}`
    );
  }
  for (const w of s.warnings ?? []) lines.push(`Warning: ${w}`);
  if (s.error) lines.push(`Note: summary partly unavailable (${s.error})`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));

/** Directory holding the bundled example designs: $OPROCKET_EXAMPLES_DIR, else <repo>/examples next to the package. */
export function examplesDir(): string | undefined {
  const candidates = [
    process.env.OPROCKET_EXAMPLES_DIR,
    path.resolve(here, "..", "..", "examples"), // <repo>/mcp/{dist,src} -> <repo>/examples
    path.resolve(here, "..", "examples"), // packaged copy next to dist/
  ].filter((x): x is string => !!x);
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isDirectory());
}

export interface ExampleInfo {
  name: string;
  file: string;
  path: string;
  size_bytes: number;
}

export function listExamples(): ExampleInfo[] {
  const dir = examplesDir();
  if (!dir) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(ork|rkt)$/i.test(f))
    .sort((a, b) => a.localeCompare(b))
    .map((f) => ({
      name: f.replace(/\.(ork|rkt)$/i, ""),
      file: f,
      path: path.join(dir, f),
      size_bytes: fs.statSync(path.join(dir, f)).size,
    }));
}

export function findExample(name: string): ExampleInfo | undefined {
  const n = name.trim().toLowerCase().replace(/\.(ork|rkt)$/, "");
  const all = listExamples();
  return all.find((e) => e.name.toLowerCase() === n) ?? all.find((e) => e.name.toLowerCase().includes(n));
}

/**
 * Optional confinement: with OPROCKET_MCP_ROOTS set (folders separated by ; on Windows, : elsewhere), tools only read or
 * write files inside those folders (bundled examples stay readable). Unset means unrestricted, which is right for a local stdio server.
 */
export function allowedRoots(): string[] {
  return (process.env.OPROCKET_MCP_ROOTS ?? "").split(path.delimiter).map((r) => r.trim()).filter(Boolean).map((r) => path.resolve(r));
}

function realOrSelf(p: string): string {
  // resolve symlinks on the deepest existing ancestor so a link inside a root cannot point outside it
  let cur = path.resolve(p);
  const tail: string[] = [];
  while (!fs.existsSync(cur)) {
    const up = path.dirname(cur);
    if (up === cur) break;
    tail.unshift(path.basename(cur));
    cur = up;
  }
  try { cur = fs.realpathSync(cur); } catch { /* keep */ }
  return path.join(cur, ...tail);
}

export function assertPathAllowed(p: string, what: "read" | "write"): void {
  const roots = allowedRoots();
  if (!roots.length) return;
  const target = realOrSelf(p);
  const inside = (dir: string) => {
    const rel = path.relative(realOrSelf(dir), target);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };
  const ex = examplesDir();
  if (what === "read" && ex && inside(ex)) return;
  if (!roots.some(inside)) {
    throw new ToolError(`Refusing to ${what} ${path.resolve(p)}: this server only allows files inside ${roots.join(", ")} (OPROCKET_MCP_ROOTS).`);
  }
}

/** Resolve a user-supplied rocket path; also accepts the bare name of a bundled example. */
export function resolveRocketPath(p: string): string {
  const raw = p.trim().replace(/^"(.*)"$/, "$1");
  const abs = path.resolve(raw);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    if (!/\.(ork|rkt)$/i.test(abs)) throw new ToolError(`Only .ork and .rkt rocket files can be opened (got ${path.basename(abs)}).`);
    assertPathAllowed(abs, "read");
    return abs;
  }
  const ex = findExample(raw);
  if (ex) return ex.path;
  const names = listExamples().map((e) => e.name);
  throw new ToolError(
    `File not found: ${abs}. Give an absolute path to a .ork/.rkt file` +
      (names.length ? `, or the name of a bundled example (${names.slice(0, 6).join(", ")}${names.length > 6 ? ", ..." : ""}; see oprocket_list_examples).` : ".")
  );
}

export function isInsideExamples(p: string): boolean {
  const dir = examplesDir();
  if (!dir) return false;
  const rel = path.relative(dir, path.resolve(p));
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}
