/**
 * Simulation result shaping: headline numbers, events and a down-sampled trajectory table sized for an LLM context.
 */
import { ToolError } from "./errors.js";
import { describe, num, q, short, type Q } from "./units.js";
import { cleanUnit, mdTable } from "./util.js";

export interface FlightSummary {
  maxAltitude: number;
  maxVelocity: number;
  maxAcceleration: number;
  maxMach: number;
  timeToApogee: number;
  flightTime: number;
  groundHitVelocity: number;
  launchRodVelocity: number;
  deploymentVelocity: number;
  optimumDelay: number;
}

export interface SimBrief {
  id: string;
  name: string;
  status: string;
  configId: string;
  configName: string;
  summary?: FlightSummary;
}

export interface FlightEvent {
  type: string;
  label: string;
  time: number;
  source?: string;
}

export interface Branch {
  name: string;
  points: number;
  events: FlightEvent[];
  variables?: { key: string; name: string; symbol: string; unit: string }[];
  data?: Record<string, number[]>;
}

export interface SimResults {
  simulation: SimBrief;
  summary: FlightSummary;
  warnings: string[];
  branches: Branch[];
  computeMillis?: number;
}

export const DEFAULT_VARIABLES = [
  "time",
  "altitude",
  "vertical_velocity",
  "vertical_acceleration",
  "mach_number",
  "thrust",
  "stability_margin_calibers",
];

export function summaryData(s: FlightSummary) {
  return {
    apogee: q(s.maxAltitude, "length"),
    max_velocity: q(s.maxVelocity, "velocity"),
    max_acceleration_m_s2: s.maxAcceleration,
    max_mach: s.maxMach,
    time_to_apogee: q(s.timeToApogee, "time"),
    flight_time: q(s.flightTime, "time"),
    ground_hit_velocity: q(s.groundHitVelocity, "velocity"),
    launch_rod_clearance_velocity: q(s.launchRodVelocity, "velocity"),
    deployment_velocity: q(s.deploymentVelocity, "velocity"),
    optimum_ejection_delay: q(s.optimumDelay, "time"),
  };
}

export function summaryText(s: FlightSummary): string {
  return [
    `- Apogee: ${describe(s.maxAltitude, "length")} at t=${num(s.timeToApogee)} s`,
    `- Max velocity: ${describe(s.maxVelocity, "velocity")} (Mach ${num(s.maxMach, 3)}); max acceleration ${num(s.maxAcceleration)} m/s² (${num(s.maxAcceleration / 9.80665, 3)} g)`,
    `- Velocity leaving the launch rod: ${describe(s.launchRodVelocity, "velocity")}${s.launchRodVelocity < 15 ? "  (low: rule of thumb is >= 15 m/s / 50 ft/s off the rod)" : ""}`,
    `- Recovery deployment velocity: ${describe(s.deploymentVelocity, "velocity")}; optimum ejection delay ${num(s.optimumDelay)} s`,
    `- Ground hit velocity: ${describe(s.groundHitVelocity, "velocity")}${s.groundHitVelocity > 6 ? "  (> 6 m/s: hard landing, check recovery)" : ""}; total flight time ${num(s.flightTime)} s`,
  ].join("\n");
}

/** Normalise "Vertical velocity", "vertical-velocity", "Altitude" -> "vertical_velocity" / "altitude". */
export function normVar(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export interface TableOptions {
  variables: string[];
  maxRows: number;
}

function dedupeEvents(events: FlightEvent[]): FlightEvent[] {
  const seen = new Set<string>();
  const out: FlightEvent[] = [];
  for (const e of events) {
    const k = `${e.type}|${e.time.toFixed(4)}|${e.source ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

/** Row indices: always first/last + one per event + uniform-in-time fill, capped at maxRows. */
export function nearestIndex(time: number[], t: number): number {
  const n = time.length;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (time[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(time[lo - 1] - t) <= Math.abs(time[lo] - t)) return lo - 1;
  return lo;
}

export function pickRows(time: number[], eventTimes: number[], maxRows: number): number[] {
  const n = time.length;
  if (n <= maxRows) return [...Array(n).keys()];
  const nearest = (t: number): number => nearestIndex(time, t);
  const must = new Set<number>([0, n - 1]);
  for (const t of eventTimes) must.add(nearest(t));
  let chosen = [...must].sort((a, b) => a - b);
  if (chosen.length > maxRows) {
    // too many events: keep first/last and thin evenly
    const keep = new Set<number>([chosen[0], chosen[chosen.length - 1]]);
    for (let i = 1; i < maxRows - 1; i++) keep.add(chosen[Math.round((i * (chosen.length - 1)) / (maxRows - 1))]);
    return [...keep].sort((a, b) => a - b);
  }
  const set = new Set(chosen);
  const tEnd = time[n - 1];
  const slots = maxRows - set.size;
  for (let i = 1; i <= slots; i++) {
    // fill with uniform time targets, skipping ones already taken
    const idx = nearest((i * tEnd) / (slots + 1));
    if (!set.has(idx)) set.add(idx);
  }
  // if collisions left free slots, top up by index spacing
  for (let step = 0; set.size < maxRows && step < n; step++) {
    const idx = Math.round((step * (n - 1)) / (maxRows - 1));
    set.add(idx);
  }
  chosen = [...set].sort((a, b) => a - b);
  return chosen.slice(0, Math.max(maxRows, 2));
}

export interface TrajectoryTable {
  branch: string;
  columns: { key: string; name: string; unit: string }[];
  rows: number[][];
  row_events: (string | null)[];
  total_points: number;
}

export function buildTable(branch: Branch, opts: TableOptions): { table: TrajectoryTable; text: string } {
  const data = branch.data ?? {};
  const vars = branch.variables ?? [];
  const available = vars.map((v) => v.key);
  const wanted: string[] = [];
  for (const raw of opts.variables) {
    const k = normVar(raw);
    const hit = available.find((a) => a === k) ?? vars.find((v) => normVar(v.name) === k)?.key;
    if (!hit) {
      throw new ToolError(`Unknown variable '${raw}'. Available variables: ${available.join(", ")}.`);
    }
    if (!wanted.includes(hit)) wanted.push(hit);
  }
  if (!wanted.includes("time")) wanted.unshift("time");
  const time = data["time"] ?? [];
  const events = dedupeEvents(branch.events);
  const rowsIdx = pickRows(
    time,
    events.filter((e) => e.type !== "SIMULATION_END" && e.type !== "LAUNCH").map((e) => e.time),
    opts.maxRows
  );
  const cols = wanted.map((k) => {
    const v = vars.find((x) => x.key === k)!;
    return { key: k, name: v.name, unit: cleanUnit(v.unit) };
  });
  const rows = rowsIdx.map((i) => wanted.map((k) => (data[k] ?? [])[i] ?? NaN));
  // label each row that holds an event (each event goes on the sample nearest to its time)
  const labelsByRow = new Map<number, string[]>();
  for (const e of events) {
    if (e.type === "SIMULATION_END" || e.type === "LAUNCH") continue;
    const idx = nearestIndex(time, e.time);
    const rowPos = rowsIdx.indexOf(idx);
    if (rowPos < 0) continue;
    const arr = labelsByRow.get(rowPos) ?? [];
    if (!arr.includes(e.label)) arr.push(e.label);
    labelsByRow.set(rowPos, arr);
  }
  const rowEvents = rowsIdx.map((_, i) => (labelsByRow.has(i) ? labelsByRow.get(i)!.join(" + ") : null));
  const headers = [...cols.map((c) => (c.unit ? `${c.key} (${c.unit})` : c.key)), "event"];
  const text = mdTable(
    headers,
    rows.map((r, i) => [...r, rowEvents[i] ?? ""])
  );
  return { table: { branch: branch.name, columns: cols, rows, row_events: rowEvents, total_points: branch.points }, text };
}

export function eventsText(branches: Branch[]): string {
  const multi = branches.length > 1;
  return branches
    .map((b) => {
      const ev = dedupeEvents(b.events)
        .filter((e) => e.type !== "SIMULATION_END")
        .map((e) => `  t=${num(e.time, 4)} s  ${e.label}${e.source ? ` (${e.source})` : ""}`)
        .join("\n");
      return (multi ? `${b.name}:\n` : "") + ev;
    })
    .join("\n");
}

export interface FormatOptions {
  variables: string[];
  maxRows: number;
  branchIndex: number;
  heading: string;
}

export function formatResults(res: SimResults, o: FormatOptions): { text: string; data: Record<string, unknown> } {
  if (res.branches.length === 0) throw new ToolError("The simulation produced no flight data.");
  const bi = Math.min(Math.max(0, o.branchIndex), res.branches.length - 1);
  const branch = res.branches[bi];
  const { table, text: tableText } = buildTable(branch, { variables: o.variables, maxRows: o.maxRows });
  const lines: string[] = [];
  lines.push(o.heading);
  lines.push(`Configuration: ${res.simulation.configName || res.simulation.configId}`);
  lines.push("", "Headline results:", summaryText(res.summary));
  lines.push("", "Flight events:", eventsText(res.branches));
  if (res.summary.maxAltitude < 0.5) {
    lines.push(
      "",
      "NOTE: the rocket never left the pad (apogee ~0). Typical causes: no motor in this simulation's flight configuration (oprocket_list_flight_configs, oprocket_assign_motor), a motor too weak for the mass (thrust-to-weight < 1; see the 'thrust' column), or a very short launch rod."
    );
  }
  if (res.warnings.length) lines.push("", "Warnings:", ...res.warnings.map((w) => `- ${w}`));
  lines.push(
    "",
    `Trajectory (${table.rows.length} of ${branch.points} samples${res.branches.length > 1 ? `, branch "${branch.name}"` : ""}; rows at events are labelled):`,
    tableText
  );
  if (res.branches.length > 1) {
    lines.push(`Other branches (use branch=N): ${res.branches.map((b, i) => `${i}=${b.name}`).join(", ")}`);
  }
  lines.push("", `Other variables available: ask with variables=[...] (e.g. ${["angle_of_attack", "drag_coefficient", "total_velocity", "air_density", "cg_location", "cp_location"].join(", ")}).`);
  const data = {
    simulation: { id: res.simulation.id, name: res.simulation.name, config_id: res.simulation.configId, config_name: res.simulation.configName },
    results: summaryData(res.summary),
    events: dedupeEvents(res.branches[bi].events).map((e) => ({ type: e.type, label: e.label, time_s: e.time, source: e.source ?? null })),
    warnings: res.warnings,
    branches: res.branches.map((b, i) => ({ index: i, name: b.name, points: b.points })),
    trajectory: table,
    available_variables: (branch.variables ?? []).map((v) => ({ key: v.key, name: v.name, unit: cleanUnit(v.unit) })),
    ...(res.computeMillis !== undefined ? { compute_ms: res.computeMillis } : {}),
  };
  return { text: lines.join("\n"), data };
}

export type { Q };
export { short };
