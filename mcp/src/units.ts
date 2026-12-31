/**
 * Unit handling for the OPRocket MCP server.
 *
 * The engine speaks SI (m, kg, s, rad, K, Pa, m/s). Agents think in mm / g / inches, so every numeric
 * input accepts either a bare number (ALWAYS SI) or a string with a unit ("25 mm", "1.5 in", "30 g",
 * "2 oz", "45 deg", "10 mph", "100 ft", "5 ft 3 in", "1 1/2 in").
 */

export type Kind =
  | "length"
  | "mass"
  | "angle"
  | "velocity"
  | "time"
  | "area"
  | "density"
  | "temperature"
  | "pressure"
  | "force"
  | "impulse"
  | "inertia";

interface UnitDef {
  kind: Kind;
  /** multiply the value by this to get SI (after adding `offset`) */
  factor: number;
  /** value is (x + offset) * factor; used for degC / degF */
  offset?: number;
  /** canonical label used in messages */
  label: string;
}

const U = (kind: Kind, factor: number, label: string, offset?: number): UnitDef => ({ kind, factor, label, offset });

const INCH = 0.0254;
const FOOT = 0.3048;
const LB = 0.45359237;
const OZ = LB / 16;

const TABLE: Record<string, UnitDef> = {};
function add(names: string[], def: UnitDef): void {
  for (const n of names) TABLE[n.toLowerCase()] = def;
}

// length
add(["m", "meter", "meters", "metre", "metres"], U("length", 1, "m"));
add(["cm", "centimeter", "centimeters", "centimetre", "centimetres"], U("length", 0.01, "cm"));
add(["mm", "millimeter", "millimeters", "millimetre", "millimetres"], U("length", 0.001, "mm"));
add(["km", "kilometer", "kilometers", "kilometre", "kilometres"], U("length", 1000, "km"));
add(["in", "inch", "inches"], U("length", INCH, "in"));
add(["ft", "foot", "feet"], U("length", FOOT, "ft"));
add(["yd", "yard", "yards"], U("length", 0.9144, "yd"));
add(["mi", "mile", "miles"], U("length", 1609.344, "mi"));
add(["thou", "mil"], U("length", 0.0000254, "mil"));
// mass
add(["kg", "kilogram", "kilograms"], U("mass", 1, "kg"));
add(["g", "gram", "grams"], U("mass", 0.001, "g"));
add(["mg", "milligram", "milligrams"], U("mass", 0.000001, "mg"));
add(["lb", "lbs", "pound", "pounds"], U("mass", LB, "lb"));
add(["oz", "ounce", "ounces"], U("mass", OZ, "oz"));
// angle
add(["rad", "radian", "radians"], U("angle", 1, "rad"));
add(["deg", "degree", "degrees", "°", "º"], U("angle", Math.PI / 180, "deg"));
add(["mrad"], U("angle", 0.001, "mrad"));
// velocity
add(["m/s", "mps"], U("velocity", 1, "m/s"));
add(["km/h", "kmh", "kph", "kmph"], U("velocity", 1 / 3.6, "km/h"));
add(["mph", "mi/h"], U("velocity", 0.44704, "mph"));
add(["ft/s", "fps"], U("velocity", FOOT, "ft/s"));
add(["kt", "kts", "knot", "knots"], U("velocity", 1852 / 3600, "kt"));
add(["cm/s"], U("velocity", 0.01, "cm/s"));
// time
add(["s", "sec", "secs", "second", "seconds"], U("time", 1, "s"));
add(["ms", "millisecond", "milliseconds"], U("time", 0.001, "ms"));
add(["min", "mins", "minute", "minutes"], U("time", 60, "min"));
add(["h", "hr", "hrs", "hour", "hours"], U("time", 3600, "h"));
// temperature
add(["k", "kelvin"], U("temperature", 1, "K"));
add(["c", "°c", "degc", "celsius", "deg c"], U("temperature", 1, "°C", 273.15));
add(["f", "°f", "degf", "fahrenheit", "deg f"], U("temperature", 5 / 9, "°F", 459.67));
// pressure
add(["pa", "pascal", "pascals"], U("pressure", 1, "Pa"));
add(["kpa"], U("pressure", 1000, "kPa"));
add(["hpa", "mbar", "millibar"], U("pressure", 100, "mbar"));
add(["bar"], U("pressure", 100000, "bar"));
add(["psi"], U("pressure", 6894.757293168, "psi"));
add(["atm"], U("pressure", 101325, "atm"));
add(["inhg"], U("pressure", 3386.389, "inHg"));
add(["mmhg", "torr"], U("pressure", 133.322387415, "mmHg"));
// density
add(["kg/m3", "kg/m^3", "kg/m³"], U("density", 1, "kg/m³"));
add(["g/cm3", "g/cm^3", "g/cm³", "g/ml"], U("density", 1000, "g/cm³"));
add(["lb/ft3", "lb/ft^3", "lb/ft³"], U("density", LB / FOOT ** 3, "lb/ft³"));
add(["lb/in3", "lb/in^3", "lb/in³"], U("density", LB / INCH ** 3, "lb/in³"));
// area
add(["m2", "m^2", "m²"], U("area", 1, "m²"));
add(["cm2", "cm^2", "cm²"], U("area", 1e-4, "cm²"));
add(["mm2", "mm^2", "mm²"], U("area", 1e-6, "mm²"));
add(["in2", "in^2", "in²", "sqin"], U("area", INCH ** 2, "in²"));
add(["ft2", "ft^2", "ft²", "sqft"], U("area", FOOT ** 2, "ft²"));
// force / impulse
add(["n", "newton", "newtons"], U("force", 1, "N"));
add(["kn"], U("force", 1000, "kN"));
add(["lbf"], U("force", 4.4482216152605, "lbf"));
add(["ns", "n·s", "n*s", "n-s", "newton-second", "newton-seconds"], U("impulse", 1, "N·s"));
// inertia
add(["kg·m2", "kg*m2", "kg·m²", "kg*m^2", "kgm2"], U("inertia", 1, "kg·m²"));

export class QuantityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuantityError";
  }
}

export interface ParsedQuantity {
  /** the value in SI (rad for angles, K for temperatures, ...) */
  si: number;
  /** present only when the input carried a unit */
  kind?: Kind;
  /** canonical unit label when the input carried one */
  unit?: string;
}

const NUM = String.raw`[+-]?(?:\d+\s+\d+\/\d+|\d+\/\d+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`;
const SEGMENT = new RegExp(String.raw`^\s*(${NUM})\s*([^\s\d+\-.][^\s]*)?`);

function parseNumberToken(tok: string): number {
  const t = tok.trim();
  const sign = t.startsWith("-") ? -1 : 1;
  const body = t.replace(/^[+-]/, "");
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(body);
  if (mixed) return sign * (Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]));
  const frac = /^(\d+)\/(\d+)$/.exec(body);
  if (frac) return sign * (Number(frac[1]) / Number(frac[2]));
  return sign * Number(body);
}

function lookupUnit(raw: string): UnitDef | undefined {
  const key = raw.toLowerCase().replace(/\.$/, "");
  return TABLE[key] ?? TABLE[key.replace(/\s+/g, "")];
}

/** Names accepted for a given kind, for error messages. */
export function unitsFor(kind: Kind): string[] {
  const seen = new Set<string>();
  for (const d of Object.values(TABLE)) if (d.kind === kind) seen.add(d.label);
  return [...seen];
}

/**
 * Parse a number-or-string quantity into SI.
 * - number           -> taken as SI as-is
 * - "25"             -> bare numeric string, SI as-is
 * - "25 mm", "1.5in" -> converted using the unit
 * - "5 ft 3 in", "5'3\"" -> compound lengths are summed
 * @param expected when given and the unit belongs to a different physical kind, an error explains the mismatch
 */
export function parseQuantity(input: unknown, expected?: Kind): ParsedQuantity {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new QuantityError(`Value ${String(input)} is not a finite number.`);
    return { si: input };
  }
  if (typeof input !== "string") {
    throw new QuantityError(
      `Expected a number (SI) or a string with a unit such as "25 mm", got ${JSON.stringify(input)}.`
    );
  }
  let s = input.trim();
  if (s === "") throw new QuantityError("Empty value. Provide a number (SI) or a string with a unit such as \"25 mm\".");
  // feet/inches marks: 5'3" -> "5 ft 3 in"
  if (/['"]/.test(s)) s = s.replace(/'/g, " ft ").replace(/"/g, " in ").replace(/\s+/g, " ").trim();

  let rest = s;
  let total = 0;
  let kind: Kind | undefined;
  let unitLabel: string | undefined;
  let segments = 0;
  while (rest.length > 0) {
    const m = SEGMENT.exec(rest);
    if (!m) throw new QuantityError(unparseable(input));
    const value = parseNumberToken(m[1]);
    if (!Number.isFinite(value)) throw new QuantityError(unparseable(input));
    const unitRaw = m[2];
    rest = rest.slice(m[0].length).trim();
    segments++;
    if (!unitRaw) {
      if (segments > 1 || rest.length > 0) throw new QuantityError(unparseable(input));
      return { si: value };
    }
    const def = lookupUnit(unitRaw);
    if (!def) throw new QuantityError(unknownUnit(input, unitRaw, expected));
    if (kind && def.kind !== kind) {
      throw new QuantityError(`Mixed units in "${input}" (${kind} and ${def.kind}).`);
    }
    if (def.offset !== undefined) {
      if (segments > 1 || rest.length > 0) throw new QuantityError(unparseable(input));
    }
    kind = def.kind;
    unitLabel = def.label;
    total += (value + (def.offset ?? 0)) * def.factor;
  }
  if (expected && kind && kind !== expected) {
    throw new QuantityError(
      `"${input}" is a ${kind} but this value must be a ${expected}. ` +
        `Use a ${expected} unit (${unitsFor(expected).slice(0, 6).join(", ")}) or a bare SI number.`
    );
  }
  return { si: total, kind, unit: unitLabel };
}

function unparseable(input: string): string {
  return `Cannot parse "${input}" as a quantity. Use a bare SI number (m, kg, rad, m/s) or "<number> <unit>", e.g. "25 mm", "1.5 in", "30 g", "45 deg", "10 mph".`;
}

function unknownUnit(input: string, unit: string, expected?: Kind): string {
  const hint = expected
    ? ` Units for a ${expected}: ${unitsFor(expected).join(", ")}.`
    : ` Supported: mm cm m in ft | g kg oz lb | deg rad | m/s mph km/h ft/s kt | s ms min | K °C °F | Pa mbar psi atm.`;
  return `Unknown unit "${unit}" in "${input}".${hint}`;
}

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

/** Format a number with `sig` significant digits, no trailing zeros, no exponent for sane magnitudes. */
export function num(x: number, sig = 4): string {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e6 || a < 1e-4) return Number(x.toPrecision(sig)).toExponential().replace("e+", "e");
  const decimals = Math.max(0, sig - 1 - Math.floor(Math.log10(a)));
  return String(Number(x.toFixed(Math.min(decimals, 10))));
}

/** SI base unit label for a kind (what bare numbers mean). */
export const SI_UNIT: Record<Kind, string> = {
  length: "m",
  mass: "kg",
  angle: "rad",
  velocity: "m/s",
  time: "s",
  area: "m²",
  density: "kg/m³",
  temperature: "K",
  pressure: "Pa",
  force: "N",
  impulse: "N·s",
  inertia: "kg·m²",
};

/** Short metric-only form for compact trees/tables: "25 mm", "13.2 g", "1.2 m". */
export function short(si: number, kind: Kind): string {
  switch (kind) {
    case "length":
      return Math.abs(si) >= 1 ? `${num(si)} m` : `${num(si * 1000)} mm`;
    case "mass":
      return Math.abs(si) >= 1 ? `${num(si)} kg` : `${num(si * 1000)} g`;
    case "angle":
      return `${num((si * 180) / Math.PI, 4)}°`;
    case "temperature":
      return `${num(si - 273.15)} °C`;
    case "area":
      return `${num(si * 1e4)} cm²`;
    case "density":
      return `${num(si)} kg/m³`;
    default:
      return `${num(si)} ${SI_UNIT[kind]}`;
  }
}

/** Both SI and friendly units: "25 mm (0.9843 in)", "13.2 g (0.466 oz)", "45° (0.7854 rad)". */
export function describe(si: number, kind: Kind): string {
  if (!Number.isFinite(si)) return String(si);
  switch (kind) {
    case "length":
      return Math.abs(si) >= 1
        ? `${num(si)} m (${num(si / FOOT)} ft)`
        : `${num(si * 1000)} mm (${num(si / INCH)} in)`;
    case "mass":
      return Math.abs(si) >= 1 ? `${num(si)} kg (${num(si / LB)} lb)` : `${num(si * 1000)} g (${num(si / OZ)} oz)`;
    case "angle":
      return `${num((si * 180) / Math.PI)}° (${num(si)} rad)`;
    case "velocity":
      return `${num(si)} m/s (${num(si / 0.44704)} mph)`;
    case "time":
      return Math.abs(si) >= 120 ? `${num(si)} s (${num(si / 60)} min)` : `${num(si)} s`;
    case "temperature":
      return `${num(si)} K (${num(si - 273.15)} °C)`;
    case "pressure":
      return `${num(si)} Pa (${num(si / 100)} mbar)`;
    case "density":
      return `${num(si)} kg/m³ (${num(si / 1000)} g/cm³)`;
    case "area":
      return `${num(si * 1e4)} cm² (${num(si / INCH ** 2)} in²)`;
    case "force":
      return `${num(si)} N (${num(si / 4.4482216152605)} lbf)`;
    case "impulse":
      return `${num(si)} N·s`;
    case "inertia":
      return `${num(si)} kg·m²`;
  }
}

export interface Q {
  /** value in SI */
  value: number;
  /** SI unit of `value` */
  unit: string;
  /** SI plus a friendly unit for humans */
  display: string;
}

/** Structured quantity: SI value + unit + friendly display. */
export function q(si: number, kind: Kind): Q {
  return { value: si, unit: SI_UNIT[kind], display: describe(si, kind) };
}

export const RAD2DEG = 180 / Math.PI;
