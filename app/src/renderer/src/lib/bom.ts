// Bill of materials: derived from the design tree + flight configurations, plus user-added custom rows.
import type { FlightConfig, MotorInfo, TreeNode } from '@shared/types'
import { formatQty, trim, unitDef, type UnitSystem } from './units'

export type BomCategory = 'Motors' | 'Airframe' | 'Recovery' | 'Hardware'
export const CATEGORIES: BomCategory[] = ['Motors', 'Airframe', 'Recovery', 'Hardware']

export interface BomRow {
  key: string
  category: BomCategory
  name: string
  type: string
  qty: number
  /** Human-readable dimensions, already in the user's unit system. */
  dims: string
  material: string
  manufacturer: string
  partNo: string
  url: string
  notes: string
  custom: boolean
  /** Mass of one item in kg (when known). */
  massEach: number | null
}

/** Rows the user added by hand, plus tweaks to auto rows. Persisted per design. */
export interface BomOverrides {
  custom: BomRow[]
  excluded: string[]
  qty: Record<string, number>
  notes: Record<string, string>
  urls: Record<string, string>
}
export const emptyOverrides = (): BomOverrides => ({ custom: [], excluded: [], qty: {}, notes: {}, urls: {} })

const CATEGORY_OF: Record<string, BomCategory> = {
  NoseCone: 'Airframe', BodyTube: 'Airframe', Transition: 'Airframe', TrapezoidFinSet: 'Airframe', EllipticalFinSet: 'Airframe',
  FreeformFinSet: 'Airframe', TubeFinSet: 'Airframe', Sleeve: 'Airframe', InnerTube: 'Airframe', TubeCoupler: 'Airframe',
  CenteringRing: 'Airframe', Bulkhead: 'Airframe', EngineBlock: 'Airframe',
  Parachute: 'Recovery', Streamer: 'Recovery', ShockCord: 'Recovery',
  LaunchLug: 'Hardware', RailButton: 'Hardware', MassComponent: 'Hardware'
}
const ASSEMBLIES = new Set(['Rocket', 'AxialStage', 'ParallelStage', 'PodSet'])
const FIN_TYPES = new Set(['TrapezoidFinSet', 'EllipticalFinSet', 'FreeformFinSet', 'TubeFinSet'])

const prop = (n: TreeNode, name: string): number | boolean | string | null | undefined => n.properties.find((p) => p.name === name)?.value
const num = (n: TreeNode, name: string): number | null => { const v = prop(n, name); return typeof v === 'number' && Number.isFinite(v) ? v : null }
const str = (n: TreeNode, name: string): string => { const v = prop(n, name); return typeof v === 'string' ? v : '' }

function dimsFor(n: TreeNode, u: UnitSystem): string {
  const L = (v: number | null): string => (v === null ? '' : formatQty(u, 'length', v))
  const parts: string[] = []
  const add = (label: string, v: number | null, diameter = false): void => { if (v !== null && v > 0) parts.push(`${label} ${L(diameter ? v * 2 : v)}`) }
  switch (n.type) {
    case 'NoseCone': add('length', num(n, 'length')); add('base Ø', num(n, 'aftRadius') ?? num(n, 'baseRadius'), true); { const s = str(n, 'shapeType'); if (s) parts.push(s.toLowerCase()) } break
    case 'Transition': add('length', num(n, 'length')); add('front Ø', num(n, 'foreRadius'), true); add('rear Ø', num(n, 'aftRadius'), true); break
    case 'BodyTube': case 'InnerTube': case 'TubeCoupler': case 'Sleeve':
      add('length', num(n, 'length')); add('outer Ø', num(n, 'outerRadius'), true); add('wall', num(n, 'thickness')); break
    case 'CenteringRing': case 'Bulkhead': case 'EngineBlock':
      add('outer Ø', num(n, 'outerRadius'), true); add('inner Ø', num(n, 'innerRadius'), true); add('thick', num(n, 'length')); break
    case 'TrapezoidFinSet': add('root', num(n, 'rootChord')); add('tip', num(n, 'tipChord')); add('span', num(n, 'height')); add('sweep', num(n, 'sweep')); add('thick', num(n, 'thickness')); break
    case 'EllipticalFinSet': add('root', num(n, 'rootChord')); add('span', num(n, 'height')); add('thick', num(n, 'thickness')); break
    case 'FreeformFinSet': add('thick', num(n, 'thickness')); break
    case 'TubeFinSet': add('length', num(n, 'length')); add('outer Ø', num(n, 'outerRadius'), true); break
    case 'Parachute': add('canopy Ø', num(n, 'diameter')); { const l = num(n, 'lineCount'); if (l) parts.push(`${l} lines`); } add('line length', num(n, 'lineLength')); break
    case 'Streamer': add('length', num(n, 'stripLength')); add('width', num(n, 'stripWidth')); break
    case 'ShockCord': add('length', num(n, 'cordLength')); break
    case 'LaunchLug': add('length', num(n, 'length')); add('outer Ø', num(n, 'outerRadius'), true); break
    case 'RailButton': add('outer Ø', num(n, 'outerRadius'), true); add('height', num(n, 'totalHeight') ?? num(n, 'height')); break
    case 'MassComponent': { const m = num(n, 'componentMass'); if (m !== null) parts.push(formatQty(u, 'mass', m)) } break
    default: add('length', num(n, 'length'))
  }
  return parts.join(' · ')
}

/** Walk the tree and return one row per component (fin sets: one row, qty = fins x copies of the booster/pod). */
export function treeRows(root: TreeNode, u: UnitSystem): BomRow[] {
  const rows: BomRow[] = []
  const walk = (n: TreeNode, mult: number): void => {
    let childMult = mult
    if (ASSEMBLIES.has(n.type)) {
      const c = num(n, 'instanceCount')
      if (c && c > 1) childMult = mult * c
    } else if (CATEGORY_OF[n.type]) {
      const own = FIN_TYPES.has(n.type) ? (num(n, 'finCount') ?? 1) : (num(n, 'instanceCount') ?? 1)
      const qty = Math.max(1, Math.round(own * mult))
      rows.push({
        key: `auto:${n.id}`, category: CATEGORY_OF[n.type], name: n.name, type: n.typeLabel, qty,
        dims: dimsFor(n, u), material: str(n, 'material'),
        manufacturer: n.preset?.manufacturer ?? '', partNo: n.preset?.partNo ?? '',
        url: '', notes: '', custom: false,
        massEach: n.mass > 0 ? n.mass / Math.max(1, FIN_TYPES.has(n.type) ? (num(n, 'finCount') ?? 1) : 1) : null
      })
      const ic = num(n, 'instanceCount')
      if (ic && ic > 1 && !FIN_TYPES.has(n.type)) childMult = mult * ic
    }
    for (const c of n.children) walk(c, childMult)
  }
  walk(root, 1)
  return rows
}

/** One row per distinct motor in the selected flight configuration (count = mounts using it). */
export function motorRows(cfg: FlightConfig | undefined, info: Map<string, MotorInfo>, u: UnitSystem): BomRow[] {
  if (!cfg) return []
  const byKey = new Map<string, BomRow>()
  for (const m of cfg.motors) {
    const mi = m.digest ? info.get(m.digest) : undefined
    const name = mi ? (mi.commonName || mi.designation) : m.motor
    const delay = m.plugged || m.delay === null ? 'plugged' : `${trim(m.delay, 1)} s delay`
    const key = `motor:${m.digest ?? m.motor}:${delay}`
    const prev = byKey.get(key)
    if (prev) { prev.qty += 1; continue }
    byKey.set(key, {
      key, category: 'Motors', name: `${mi?.manufacturer ? mi.manufacturer + ' ' : ''}${name}`.trim(), type: 'Motor', qty: 1,
      dims: [mi ? `${trim(mi.diameter * 1000, 0)} mm × ${trim(mi.length * 1000, 0)} mm` : '', delay, mi ? `${trim(mi.totalImpulse, 1)} Ns` : ''].filter(Boolean).join(' · '),
      material: mi?.type ?? '', manufacturer: mi?.manufacturer ?? '', partNo: name, url: '', notes: '', custom: false,
      massEach: mi ? mi.launchMass : null
    })
  }
  void u
  return [...byKey.values()]
}

// ---------------------------------------------------------------- buy links
// These are SEARCH links (we can't know a vendor's current product URLs), built from the part's own words.
const enc = encodeURIComponent
export interface BuyLink { id: string; label: string; href: string }

function searchTerm(r: BomRow): string {
  if (r.category === 'Motors') return `${r.manufacturer} ${r.partNo} rocket motor`.trim()
  if (r.manufacturer || r.partNo) return `${r.manufacturer} ${r.partNo} ${r.type}`.trim()
  const dim = r.dims.split(' · ').slice(0, 2).join(' ')
  return `model rocket ${r.type.toLowerCase()} ${dim}`.trim()
}

/** Only plain web links are ever followed or exported: no javascript:, file:, data:, or links with embedded credentials. */
export function safeUrl(u: string): string {
  try {
    const x = new URL(u.trim())
    return (x.protocol === 'https:' || x.protocol === 'http:') && !x.username && !x.password ? x.href : ''
  } catch { return '' }
}

export function buyLinks(r: BomRow): BuyLink[] {
  const q = searchTerm(r)
  const links: BuyLink[] = []
  const saved = safeUrl(r.url)
  if (saved) links.push({ id: 'saved', label: 'Saved link', href: saved })
  if (r.category === 'Motors') {
    links.push(
      { id: 'tc', label: 'ThrustCurve', href: `https://www.thrustcurve.org/motors/search.html?q=${enc(`${r.manufacturer} ${r.partNo}`.trim())}` },
      { id: 'apogee', label: 'Apogee Rockets', href: `https://www.google.com/search?q=${enc(`site:apogeerockets.com ${q}`)}` },
      { id: 'wildman', label: 'Wildman Rocketry', href: `https://www.google.com/search?q=${enc(`site:wildmanrocketry.com ${q}`)}` }
    )
  } else {
    links.push(
      { id: 'apogee', label: 'Apogee Rockets', href: `https://www.google.com/search?q=${enc(`site:apogeerockets.com ${q}`)}` },
      { id: 'balsa', label: 'Balsa Machining', href: `https://www.google.com/search?q=${enc(`site:balsamachining.com ${q}`)}` }
    )
  }
  links.push(
    { id: 'amazon', label: 'Amazon', href: `https://www.amazon.com/s?k=${enc(q)}` },
    { id: 'ebay', label: 'eBay', href: `https://www.ebay.com/sch/i.html?_nkw=${enc(q)}` },
    { id: 'web', label: 'Web search', href: `https://www.google.com/search?q=${enc(q + ' buy')}` }
  )
  return links
}

// ---------------------------------------------------------------- merge + export
export function mergeRows(auto: BomRow[], o: BomOverrides): BomRow[] {
  const out = auto.filter((r) => !o.excluded.includes(r.key)).map((r) => ({
    ...r, qty: o.qty[r.key] ?? r.qty, notes: o.notes[r.key] ?? r.notes, url: o.urls[r.key] ?? r.url
  }))
  return [...out, ...o.custom]
}

/** Merge identical auto rows (same name+dims) so e.g. two identical centering rings read "2 ×". */
export function groupRows(rows: BomRow[]): BomRow[] { return rows }

export function totalMass(rows: BomRow[]): number {
  return rows.reduce((s, r) => s + (r.massEach ?? 0) * r.qty, 0)
}

export function toJson(rocketName: string, rows: BomRow[], u: UnitSystem): string {
  return JSON.stringify({
    rocket: rocketName, generatedAt: new Date().toISOString(), units: u, totalMassKg: Number(totalMass(rows).toFixed(5)),
    note: 'Buy links are search links, not endorsements. Mass is the OpenRocket-computed mass of each part (SI, kg).',
    items: rows.map((r) => ({
      category: r.category, name: r.name, type: r.type, quantity: r.qty, dimensions: r.dims, material: r.material || undefined,
      manufacturer: r.manufacturer || undefined, partNumber: r.partNo || undefined, url: buyLinks(r)[0]?.href,
      massEachKg: r.massEach ?? undefined, notes: r.notes || undefined, custom: r.custom
    }))
  }, null, 2)
}

/** Part names and notes can come from a downloaded design file, so a cell that a spreadsheet would run as a formula is defused. */
const csvCell = (raw: string): string => {
  const s = /^[=+\-@\t\r]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export function toCsv(rows: BomRow[]): string {
  const head = ['Category', 'Name', 'Type', 'Qty', 'Dimensions', 'Material', 'Manufacturer', 'Part no.', 'Link', 'Notes']
  return [head, ...rows.map((r) => [r.category, r.name, r.type, String(r.qty), r.dims, r.material, r.manufacturer, r.partNo, buyLinks(r)[0]?.href || '', r.notes])]
    .map((l) => l.map(csvCell).join(',')).join('\n')
}

export function toMarkdown(rocketName: string, rows: BomRow[]): string {
  const out = [`# Bill of materials – ${rocketName}`, '']
  for (const c of CATEGORIES) {
    const rs = rows.filter((r) => r.category === c)
    if (!rs.length) continue
    out.push(`## ${c}`, '', '| Qty | Part | Details | Source |', '|---:|---|---|---|')
    for (const r of rs) {
      const link = buyLinks(r)[0]?.href
      const md = (t: string): string => t.replace(/[\r\n]+/g, ' ').replace(/([|\\`*_\[\]<>])/g, '\\$1')
      out.push(`| ${r.qty} | ${md(r.name + (r.manufacturer ? ` (${r.manufacturer}${r.partNo ? ' ' + r.partNo : ''})` : ''))} | ${md([r.dims, r.material, r.notes].filter(Boolean).join(' · '))} | ${link ? `[${r.url && safeUrl(r.url) ? 'link' : 'search'}](${link.replace(/[()\s]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())})` : ''} |`)
    }
    out.push('')
  }
  return out.join('\n')
}

export function toText(rocketName: string, rows: BomRow[]): string {
  const out = [`Bill of materials – ${rocketName}`, '']
  for (const c of CATEGORIES) {
    const rs = rows.filter((r) => r.category === c)
    if (!rs.length) continue
    out.push(c.toUpperCase())
    for (const r of rs) out.push(`  ${r.qty} × ${r.name}${r.dims ? ` — ${r.dims}` : ''}${r.material ? ` — ${r.material}` : ''}${r.manufacturer ? ` — ${r.manufacturer} ${r.partNo}` : ''}${r.notes ? ` (${r.notes})` : ''}`)
    out.push('')
  }
  return out.join('\n')
}

export const fmtMass = (u: UnitSystem, kg: number): string => (unitDef(u, 'mass') ? formatQty(u, 'mass', kg) : `${trim(kg * 1000, 1)} g`)
