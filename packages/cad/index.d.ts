// Types for @oprocket/cad. All lengths in the plan data are metres (SI, like the engine); CAD files are millimetres.

/** Direction in the CAD file that points from the nose tip towards the tail. */
export type CadAxis = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z'
export type ExportFormat = 'step' | 'stl' | 'stl-parts' | 'dxf' | 'svg' | 'csv'

/** A node of the engine's `rocket.get` tree (only the fields the exporter reads are listed). */
export interface RocketNode {
  id: string
  type: string
  name: string
  absX?: number
  length?: number
  properties: { name: string; value: unknown; kind?: string; readOnly?: boolean; options?: string[] }[]
  children: RocketNode[]
  instances?: { x: number; y: number; z: number; dx?: number; dy?: number; dz?: number }[]
  geometry?: Record<string, unknown>
  [k: string]: unknown
}

export interface ExportOptions {
  /** default 'step' */
  format?: ExportFormat
  /** nose-to-tail direction in the CAD file, default '+X' (nose tip at the origin) */
  axis?: CadAxis
  /** STEP only: 'assembly' (default) = one top-level assembly with a product per component; 'flat' = loose products */
  structure?: 'assembly' | 'flat'
  /** B-spline (smooth) nose cones and transitions; false = faceted cones. Default true */
  smooth?: boolean
  /** include parachutes, shock cords and mass components as simple placeholder solids. Default true */
  internals?: boolean
  /** 'all' (default) = every instance of a clustered or patterned component; 'first' = only the first */
  instances?: 'all' | 'first'
  /** STEP only: length unit declared in the file (default 'mm'; Onshape converts on import either way) */
  stepUnit?: 'mm' | 'in' | 'm'
  /** file name without extension (default: the design name) */
  baseName?: string
  /** curve samples along a nose cone / transition profile (8-200, default 48) */
  samples?: number
  /** STL only: segments around a revolved part */
  segments?: number
  /** fixed STEP time stamp (for reproducible output) */
  timestamp?: Date
}

export interface ExportedFile {
  name: string
  mime: string
  /** text files */
  text?: string
  /** binary files (per-part STL) */
  bytes?: Uint8Array
}

export interface ExportResult {
  format: ExportFormat
  axis: CadAxis
  units: 'mm' | 'in' | 'm'
  rocketName: string
  files: ExportedFile[]
  /** components that have no solid geometry (and why) */
  skipped: { id: string; name: string; type: string; reason: string }[]
  warnings: string[]
  /** the parts that were written, with the names used in the file */
  parts: { name: string; type: string; prefix: string; componentId: string; componentName: string }[]
}

export const EXPORT_FORMATS: Record<ExportFormat, { ext: string; mime: string; label: string }>
export function exportCad(tree: RocketNode, options?: ExportOptions): ExportResult
export function fileSafe(name: string): string

// ------------------------------------------------------------------------------------------------ naming

export interface PrefixInfo {
  prefix: string
  type: string
  aliases: string[]
  role: string
  what: string
  [k: string]: unknown
}
export interface HintInfo {
  key: string
  kind: string
  /** prefixes the hint is used for ('*' = all) */
  applies: string[]
  what: string
  [k: string]: unknown
}
export const PREFIXES: PrefixInfo[]
export const HINTS: HintInfo[]
export interface ParsedName {
  raw: string
  prefix: string | null
  label: string
  clean: string
  hints: Record<string, string>
  hintErrors: string[]
}
export function parsePartName(raw: string): ParsedName
export function formatPartName(prefix: string, label: string, hints?: Record<string, string | number | boolean>): string
export function parseQuantity(text: string, kind: 'len' | 'mass' | 'angle'): number
export function namingRulesMarkdown(): string
export const NAMING: {
  PREFIXES: PrefixInfo[]
  HINTS: HintInfo[]
  parsePartName: typeof parsePartName
  formatPartName: typeof formatPartName
  markdown: typeof namingRulesMarkdown
}

// ------------------------------------------------------------------------------------------------ import

export type ImportFormat = 'step' | 'table'
export type PartStatus = 'matched' | 'guessed' | 'unmatched' | 'ignored' | 'merged' | 'error'

export interface ImportInput {
  /** the file's text (STEP, CSV or JSON) */
  text: string
  fileName?: string
  format?: ImportFormat
}

export interface ImportOptions {
  /** STEP: nose-to-tail direction in the file; 'auto' (default) detects it */
  axis?: CadAxis | 'auto'
  /** STEP: 'auto' (default) puts the front of the first body part at x = 0; 'file' keeps the file's own coordinates */
  origin?: 'auto' | 'file'
  /** STEP: used when the file does not state its unit */
  units?: 'auto' | 'mm' | 'cm' | 'm' | 'in' | 'ft'
  /** parts without a recognised prefix: 'skip' (default, listed in the plan) or 'mass' (mass component of the measured size) */
  unmatched?: 'skip' | 'mass'
  /** import unmatched parts as whatever their geometry looks like */
  useGuesses?: boolean
  /** per part key (see ImportPart.key): choose a prefix ('BT', 'FIN', ...) or 'IGNORE' */
  typeOverrides?: Record<string, string>
  /** name of the new design */
  name?: string
  /** parts table: unit of the length columns (default 'mm') */
  lengthUnit?: 'mm' | 'cm' | 'm' | 'in' | 'ft'
}

export interface ImportPart {
  key: string
  /** the part's name in the file */
  name: string
  label: string
  prefix: string | null
  status: PartStatus
  /** will be created */
  include: boolean
  /** OpenRocket component type it becomes */
  type?: string
  /** one-line description of what was measured */
  summary: string
  guess?: { prefix: string; why: string }
  messages: string[]
  stage?: number
  parentKey: string | null
  hostChoices?: unknown
  /** metres, in the rocket's own frame (x from the nose tip) */
  front?: number
  length?: number
  offset?: number
  offAxis?: number
  /** what will be sent to the engine (SI) */
  create?: { type: string; props: Record<string, unknown>; material?: string; color?: string; finPoints?: [number, number][] }
}

export interface ImportPlan {
  name: string
  source: { format: ImportFormat; schema?: string; unit?: string; axis: string; axisDetected: boolean; originShift?: number; notes: string[] }
  parts: ImportPart[]
  counts: { total: number; imported: number; unmatched: number; ignored: number; errors: number }
  stages: number[]
  rocketLength: number
  warnings: string[]
}

export const IMPORT_FORMATS: { step: string[]; table: string[] }
export const AXES: CadAxis[]
export function detectFormat(fileName?: string, text?: string): ImportFormat | null
export function analyzeCad(input: ImportInput, options?: ImportOptions): ImportPlan
export function planFromStep(text: string, options?: ImportOptions): ImportPlan
export function planFromTable(text: string, options?: ImportOptions): ImportPlan
export function readTable(text: string): Record<string, string>[]

/** One engine call, as in `EngineClient.call`. */
export type EngineCall = <T = any>(method: string, params?: Record<string, unknown>) => Promise<T>

export interface BuildOptions {
  /** keys of the plan parts to create (default: every included part) */
  includeKeys?: string[]
  skipKeys?: string[]
  name?: string
}
export interface BuildResult {
  docId: string
  created: { key: string; id: string; type: string; name: string }[]
  failed: { key: string; name: string; reason: string }[]
  warnings: string[]
  summary: unknown
  tree: RocketNode
}
export function buildDesign(plan: ImportPlan, call: EngineCall, options?: BuildOptions): Promise<BuildResult>
export function importCad(input: ImportInput, call: EngineCall, options?: ImportOptions & BuildOptions): Promise<BuildResult & { plan: ImportPlan }>

export function writeStep(parts: { name: string; solid: unknown; color?: string; description?: string }[], opts?: Record<string, unknown>): string
export function readStep(text: string): { unit: { name: string; scale: number; assumed?: boolean }; schema: string; parts: unknown[]; warnings: string[]; rootName: string }
