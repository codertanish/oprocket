// The part-naming convention that ties a CAD part to an OpenRocket component.
//
//     PREFIX_Label[key=value, key=value]
//
// * PREFIX picks the OpenRocket component type (table below, case-insensitive; _ - . : or a space may follow it).
// * Label becomes the component's name in OpenRocket.
// * The optional [hints] at the very end override or add to what is measured from the geometry.
// Everything here is data so that the docs, the import dialog and the MCP tools all show the same rules.

import { rad } from './geom.js'

/**
 * type: OpenRocket class name. role: 'body' = in the stage's axial stack, 'tube' = hollow part other parts can sit in,
 * 'ext' = on the outside of a body part, 'int' = inside, 'fin' = fin set.
 */
export const PREFIXES = [
  { prefix: 'NC', type: 'NoseCone', aliases: ['NOSE', 'NOSECONE'], role: 'body', what: 'Nose cone (shape recognised from the profile; an aft shoulder is read from the geometry)' },
  { prefix: 'BT', type: 'BodyTube', aliases: ['BODY', 'BODYTUBE'], role: 'body', what: 'Body tube (outer diameter, wall thickness from the bore)' },
  { prefix: 'TR', type: 'Transition', aliases: ['TRANSITION'], role: 'body', what: 'Transition / reducer / boat tail (shape recognised from the profile)' },
  { prefix: 'FIN', type: 'TrapezoidFinSet', aliases: ['FINS', 'FINSET'], role: 'fin', what: 'Fin (trapezoidal when the outline is a trapezoid, otherwise freeform); one part per fin, or one part with count=N' },
  { prefix: 'TF', type: 'TubeFinSet', aliases: ['TUBEFIN'], role: 'fin', what: 'Tube fin (a hollow tube beside the body; imported as a tube fin set when it touches the body)' },
  { prefix: 'IT', type: 'InnerTube', aliases: ['INNER', 'INNERTUBE', 'MMT'], role: 'tube', what: 'Inner tube / motor mount tube (add mount=1 to make it a motor mount)' },
  { prefix: 'TC', type: 'TubeCoupler', aliases: ['COUPLER'], role: 'tube', what: 'Tube coupler' },
  { prefix: 'CR', type: 'CenteringRing', aliases: ['RING', 'CENTERINGRING'], role: 'int', what: 'Centering ring' },
  { prefix: 'BH', type: 'Bulkhead', aliases: ['BULKHEAD'], role: 'int', what: 'Bulkhead (a solid disc)' },
  { prefix: 'EB', type: 'EngineBlock', aliases: ['ENGINEBLOCK'], role: 'int', what: 'Engine block' },
  { prefix: 'LL', type: 'LaunchLug', aliases: ['LUG', 'LAUNCHLUG'], role: 'ext', what: 'Launch lug' },
  { prefix: 'RB', type: 'RailButton', aliases: ['RAILBUTTON'], role: 'ext', what: 'Rail button' },
  { prefix: 'MASS', type: 'MassComponent', aliases: ['WEIGHT', 'MASSCOMPONENT'], role: 'int', what: 'Mass component (cylinder of the part\'s measured size; use mass= for its weight)' },
  { prefix: 'PC', type: 'Parachute', aliases: ['CHUTE', 'PARACHUTE'], role: 'int', what: 'Parachute (packed volume)' },
  { prefix: 'SC', type: 'ShockCord', aliases: ['CORD', 'SHOCKCORD'], role: 'int', what: 'Shock cord (packed volume)' },
  { prefix: 'IGNORE', type: null, aliases: ['SKIP', 'REF', 'REFERENCE'], role: 'none', what: 'Reference geometry (motor, sketch solids, hardware): deliberately not imported, and not warned about' }
]

const BY_TOKEN = new Map()
for (const p of PREFIXES) { BY_TOKEN.set(p.prefix, p); for (const a of p.aliases) BY_TOKEN.set(a, p) }

export function prefixForType(type) {
  if (type === 'FreeformFinSet' || type === 'EllipticalFinSet') return 'FIN'
  return PREFIXES.find((p) => p.type === type)?.prefix ?? null
}

/**
 * Hint keys. kind: 'len' (mm unless a unit is written), 'mass' (g), 'angle' (degrees), 'int', 'bool', 'text', 'enum'.
 * `applies` lists the prefixes the hint is used for ('*' = all).
 */
export const HINTS = [
  { key: 'stage', kind: 'int', applies: ['NC', 'BT', 'TR'], what: 'Stage number the body part belongs to (1 = sustainer / top stage). Parts are stacked in the order of their position.' },
  { key: 'count', kind: 'int', applies: ['FIN'], what: 'Number of identical fins around the body (a single FIN part is then copied; with several parts of the same name the count is the number of parts)' },
  { key: 'n', kind: 'int', applies: ['*'], what: 'Instance number of a repeated part (written by the exporter; the lowest n defines the shape)' },
  { key: 'rotation', kind: 'angle', applies: ['FIN', 'LL', 'RB'], what: 'Angle of the first fin / lug about the rocket axis, degrees from +Y towards +Z (measured from the geometry if omitted)' },
  { key: 'od', kind: 'len', applies: ['NC', 'BT', 'TR', 'IT', 'TC', 'CR', 'BH', 'EB', 'LL', 'RB', 'MASS', 'PC', 'SC'], what: 'Outer diameter (for TR: the aft diameter) - overrides the measured value' },
  { key: 'fore_od', kind: 'len', applies: ['TR'], what: 'Fore outer diameter of a transition' },
  { key: 'id', kind: 'len', applies: ['BT', 'IT', 'TC', 'CR', 'EB', 'LL'], what: 'Inner diameter (bore) - overrides the measured value' },
  { key: 'thickness', kind: 'len', applies: ['NC', 'BT', 'TR', 'IT', 'TC', 'CR', 'EB', 'LL', 'FIN'], what: 'Wall thickness (fins: plate thickness) - overrides the measured value' },
  { key: 'length', kind: 'len', applies: ['*'], what: 'Length along the rocket axis - overrides the measured value' },
  { key: 'x', kind: 'len', applies: ['*'], what: 'Position of the front of the part, measured from the nose tip - overrides the measured position' },
  { key: 'shape', kind: 'enum', applies: ['NC', 'TR', 'FIN'], what: 'NC/TR: conical, ogive, ellipsoid, power, parabolic or haack (skips shape recognition). FIN: trapezoid, freeform or elliptical.' },
  { key: 'param', kind: 'number', applies: ['NC', 'TR'], what: 'Shape parameter of ogive / power / parabolic / haack shapes' },
  { key: 'filled', kind: 'bool', applies: ['NC', 'BT', 'TR'], what: 'Solid (no wall): 1 / 0' },
  { key: 'mount', kind: 'bool', applies: ['IT', 'BT'], what: 'Motor mount: 1 / 0' },
  { key: 'parent', kind: 'text', applies: ['*'], what: 'Name (the label, or PREFIX_Label) of the part this one sits in or on - overrides the automatic choice' },
  { key: 'material', kind: 'text', applies: ['*'], what: 'OpenRocket material name, e.g. Fiberglass, Kraft phenolic, Balsa' },
  { key: 'mass', kind: 'mass', applies: ['*'], what: 'Mass of the part (grams unless a unit is written); overrides the mass OpenRocket computes' },
  { key: 'color', kind: 'text', applies: ['*'], what: 'Colour as #rrggbb' }
]

const LEN_UNITS = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048 }
const MASS_UNITS = { g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237 }
const ANGLE_UNITS = { deg: Math.PI / 180, '°': Math.PI / 180, rad: 1 }

/** Parse "12", "12 mm", "0.5in" ... into SI. Returns NaN when it cannot be read. */
export function parseQuantity(text, kind) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z"°]*)\s*$/i.exec(String(text))
  if (!m) return NaN
  const v = Number(m[1])
  const u = m[2].toLowerCase()
  if (kind === 'len') { if (!u) return v * 0.001; return u in LEN_UNITS ? v * LEN_UNITS[u] : NaN }
  if (kind === 'mass') { if (!u) return v * 0.001; return u in MASS_UNITS ? v * MASS_UNITS[u] : NaN }
  if (kind === 'angle') { if (!u) return rad(v); return u in ANGLE_UNITS ? v * ANGLE_UNITS[u] : NaN }
  return u ? NaN : v
}

/**
 * Parse a CAD part name. Never throws. Returns
 * { raw, clean, prefix, entry, label, hints (key -> raw string), hintErrors[], instanceSuffix }.
 * `entry` is the PREFIXES row (null when the name has no recognised prefix).
 */
export function parsePartName(raw) {
  let s = String(raw ?? '').trim()
  // Onshape / most CAD tools append " <2>" or " (2)" or ":2" to repeated instances
  let instanceSuffix = null
  const inst = /\s*(?:<(\d+)>|:(\d+))\s*$/.exec(s)
  if (inst) { instanceSuffix = Number(inst[1] ?? inst[2]); s = s.slice(0, inst.index).trim() }
  // trailing [hints]
  const hints = {}
  const hintErrors = []
  const hm = /\[([^\[\]]*)\]\s*$/.exec(s)
  if (hm) {
    s = s.slice(0, hm.index).trim()
    for (const piece of hm[1].split(/[,;]/)) {
      const t = piece.trim()
      if (!t) continue
      const eq = t.indexOf('=')
      const key = (eq < 0 ? t : t.slice(0, eq)).trim().toLowerCase()
      const val = eq < 0 ? '1' : t.slice(eq + 1).trim()
      if (!HINTS.some((h) => h.key === key)) { hintErrors.push(`unknown hint '${key}'`); continue }
      hints[key] = val
    }
  }
  const clean = s
  const m = /^([A-Za-z]+)(?:([\s_\-.:]+)(.*))?$/.exec(s)
  let entry = null, label = s
  if (m) {
    const tok = m[1].toUpperCase()
    const found = BY_TOKEN.get(tok)
    // the short prefix may be followed by _ - . : or a space; the longer aliases only by _ or - (so "Body 2" or "Ring" are not claimed)
    if (found) {
      const canonical = tok === found.prefix
      const sep = m[2]
      if (canonical && (sep === undefined || sep !== '')) { entry = found; label = (m[3] ?? '').trim() }
      else if (!canonical && sep && /[_-]/.test(sep)) { entry = found; label = (m[3] ?? '').trim() }
    }
  }
  return { raw: String(raw ?? ''), clean, prefix: entry?.prefix ?? null, entry, label, hints, hintErrors, instanceSuffix }
}

/** Read a hint as SI (or number/bool/text). Returns undefined when the hint is absent, NaN-checked values become undefined and are reported via `errors`. */
export function hintValue(hints, key, errors) {
  if (!(key in hints)) return undefined
  const def = HINTS.find((h) => h.key === key)
  const raw = hints[key]
  switch (def.kind) {
    case 'len': case 'mass': case 'angle': {
      const v = parseQuantity(raw, def.kind)
      if (!Number.isFinite(v)) { errors?.push(`hint ${key}=${raw} is not a ${def.kind === 'len' ? 'length' : def.kind === 'mass' ? 'mass' : 'angle'}`); return undefined }
      return v
    }
    case 'int': case 'number': {
      const v = Number(raw)
      if (!Number.isFinite(v)) { errors?.push(`hint ${key}=${raw} is not a number`); return undefined }
      return def.kind === 'int' ? Math.round(v) : v
    }
    case 'bool': return !/^(0|false|no|off)$/i.test(raw)
    default: return raw
  }
}

/** Make a component name safe to carry in a part name (no brackets / control characters, bounded length). */
export function safeLabel(name) {
  return String(name ?? '').replace(/[\[\]]/g, (c) => (c === '[' ? '(' : ')')).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
}

/** Build a part name the way the exporter writes it. hints = {key: value-as-string}. */
export function formatPartName(prefix, label, hints = {}) {
  const h = Object.entries(hints).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${String(v).replace(/[\[\],;]/g, ' ')}`)
  return `${prefix}_${safeLabel(label) || prefix}${h.length ? `[${h.join(',')}]` : ''}`
}

/** The rules as a Markdown document (used by docs, the MCP resource and `describe_cad_rules`). */
export function namingRulesMarkdown() {
  const rows = PREFIXES.map((p) => `| \`${p.prefix}_\` | ${p.type ?? '(ignored)'} | ${p.aliases.length ? p.aliases.map((a) => '`' + a + '_`').join(', ') : ''} | ${p.what} |`)
  const hrows = HINTS.map((h) => `| \`${h.key}\` | ${h.kind === 'len' ? 'length (mm, or write a unit: 1.5in)' : h.kind === 'mass' ? 'mass (g, or write a unit: 0.4oz)' : h.kind === 'angle' ? 'angle (degrees)' : h.kind} | ${h.applies.join(', ')} | ${h.what} |`)
  return [
    '# Naming parts in your CAD model',
    '',
    'Name every part `PREFIX_Label` (for example `BT_Airframe`, `NC_Nose cone`, `FIN_Main[count=3]`). The prefix chooses the OpenRocket component, the label becomes its name, and optional `[key=value, ...]` hints at the end override what is measured from the geometry. Prefixes are not case sensitive; `_`, `-`, `.`, `:` or a space may follow the prefix.',
    '',
    '| Prefix | OpenRocket component | Also accepted | Meaning |',
    '|---|---|---|---|',
    ...rows,
    '',
    '## Hints',
    '',
    '| Hint | Value | Used by | Meaning |',
    '|---|---|---|---|',
    ...hrows,
    '',
    'Repeated parts that your CAD tool numbers (`Part <2>`, `Part:2`) are understood. Parts without a recognised prefix are listed, never silently dropped.'
  ].join('\n')
}
