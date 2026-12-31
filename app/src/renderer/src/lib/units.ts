// Display-unit conversion. The engine always speaks SI/radians; only the UI converts.
export type UnitSystem = 'metric' | 'imperial'

interface UnitDef {
  unit: string
  /** SI -> display */
  to: (si: number) => number
  /** display -> SI */
  from: (d: number) => number
  dec: number
  step: number
}

const lin = (k: number, unit: string, dec: number, step: number): UnitDef => ({ unit, to: (v) => v * k, from: (d) => d / k, dec, step })

const METRIC: Record<string, UnitDef> = {
  length: lin(1000, 'mm', 2, 1),
  'length-m': lin(1, 'm', 2, 0.5),
  mass: lin(1000, 'g', 2, 1),
  angle: lin(180 / Math.PI, '°', 1, 1),
  density: lin(0.001, 'g/cm³', 3, 0.05),
  area: lin(1e4, 'cm²', 2, 1),
  pressure: lin(0.01, 'hPa', 1, 10),
  temperature: { unit: '°C', to: (v) => v - 273.15, from: (d) => d + 273.15, dec: 1, step: 1 },
  velocity: lin(1, 'm/s', 2, 0.5),
  time: lin(1, 's', 3, 0.01),
  inertia: lin(1, 'kg·m²', 6, 0.0001),
  deg: lin(1, '°', 4, 0.1),
  percent: lin(100, '%', 1, 1)
}

const IMPERIAL: Record<string, UnitDef> = {
  length: lin(39.37007874, 'in', 2, 0.05),
  'length-m': lin(3.280839895, 'ft', 1, 1),
  mass: lin(35.27396195, 'oz', 2, 0.05),
  angle: lin(180 / Math.PI, '°', 1, 1),
  density: lin(1 / 1729.994, 'oz/in³', 4, 0.005),
  area: lin(1550.0031, 'in²', 3, 0.1),
  pressure: lin(0.0002952998, 'inHg', 2, 0.1),
  temperature: { unit: '°F', to: (v) => ((v - 273.15) * 9) / 5 + 32, from: (d) => ((d - 32) * 5) / 9 + 273.15, dec: 1, step: 1 },
  velocity: lin(3.280839895, 'ft/s', 2, 1),
  time: lin(1, 's', 3, 0.01),
  inertia: lin(1, 'kg·m²', 6, 0.0001),
  deg: lin(1, '°', 4, 0.1),
  percent: lin(100, '%', 1, 1)
}

const LENGTHISH = new Set(['motorOverhang', 'instanceSeparation'])

export function quantityFor(name: string, quantity?: string): string | undefined {
  if (quantity) return quantity
  if (LENGTHISH.has(name)) return 'length'
  return undefined
}

export function unitDef(sys: UnitSystem, quantity?: string): UnitDef | undefined {
  if (!quantity) return undefined
  return (sys === 'metric' ? METRIC : IMPERIAL)[quantity]
}

export function trim(n: number | null | undefined, dec: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  const s = n.toFixed(dec)
  if (!s.includes('.')) return s
  return s.replace(/0+$/, '').replace(/\.$/, '') || '0'
}

export function toDisplay(sys: UnitSystem, quantity: string | undefined, si: number): number {
  const d = unitDef(sys, quantity)
  return d ? d.to(si) : si
}

export function formatQty(sys: UnitSystem, quantity: string | undefined, si: number | null | undefined, opts?: { unit?: boolean; dec?: number }): string {
  if (si === null || si === undefined || Number.isNaN(si)) return '—'
  const d = unitDef(sys, quantity)
  if (!d) return trim(si, opts?.dec ?? 4)
  const out = trim(d.to(si), opts?.dec ?? d.dec)
  return opts?.unit === false ? out : `${out} ${d.unit}`
}

export function unitLabel(sys: UnitSystem, quantity?: string): string {
  return unitDef(sys, quantity)?.unit ?? ''
}

// ---------- parsing (accepts "12.5", "12.5 mm", "0.5in", "2 ft"...) ----------
const ALIASES: Record<string, Record<string, number>> = {
  length: { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 },
  'length-m': { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 },
  mass: { g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237, lbs: 0.45359237 },
  angle: { '°': Math.PI / 180, deg: Math.PI / 180, rad: 1 },
  velocity: { 'm/s': 1, 'ft/s': 0.3048, mph: 0.44704, 'km/h': 0.277778, kph: 0.277778 },
  area: { 'cm²': 1e-4, cm2: 1e-4, 'in²': 0.00064516, in2: 0.00064516, 'm²': 1, m2: 1 },
  time: { s: 1, ms: 0.001 }
}

/** Parse user text into an SI number. Returns null when it is not a number. */
export function parseQty(sys: UnitSystem, quantity: string | undefined, text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!t) return null
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([^\d\s].*)?$/i.exec(t)
  if (!m) return null
  const num = parseFloat(m[1])
  if (!isFinite(num)) return null
  const suffix = (m[2] ?? '').trim().toLowerCase()
  if (suffix && quantity && ALIASES[quantity]?.[suffix] !== undefined) return num * ALIASES[quantity][suffix]
  const d = unitDef(sys, quantity)
  if (suffix && d && suffix === d.unit.toLowerCase()) return d.from(num)
  if (suffix && !d) return null
  if (suffix && d) return null
  return d ? d.from(num) : num
}

export function stepFor(sys: UnitSystem, quantity?: string): number {
  return unitDef(sys, quantity)?.step ?? 1
}
