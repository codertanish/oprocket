// @oprocket/cad: CAD interchange for OPRocket (works in Node and in the browser; no file system access).
//
//   exportCad(tree, options)      rocket design -> STEP / STL / DXF / SVG / CSV files (as data)
//   analyzeCad(input, options)    STEP / parts table -> import plan (what each part becomes; nothing is created yet)
//   buildDesign(plan, call)       plan -> new design in the engine
//   namingRulesMarkdown()         the part-naming convention as Markdown (also in docs/CAD.md)

import { planFromStep, planFromTable } from './src/analyze.js'
import { buildDesign } from './src/build.js'
import { namingRulesMarkdown, PREFIXES, HINTS, parsePartName, formatPartName } from './src/naming.js'

export { exportCad, EXPORT_FORMATS, fileSafe } from './src/export.js'
export { buildDesign } from './src/build.js'
export { namingRulesMarkdown, PREFIXES, HINTS, parsePartName, formatPartName, parseQuantity } from './src/naming.js'
export { writeStep } from './src/step-write.js'
export { readStep } from './src/step-read.js'
export { planFromStep, planFromTable, readTable } from './src/analyze.js'
export { AXES } from './src/geom.js'

/** File extensions the importer understands, by format. */
export const IMPORT_FORMATS = {
  step: ['.step', '.stp'],
  table: ['.csv', '.json']
}

/** Guess the format from a file name / the text. */
export function detectFormat(fileName = '', text = '') {
  const ext = /\.[A-Za-z0-9]+$/.exec(fileName)?.[0]?.toLowerCase() ?? ''
  if (IMPORT_FORMATS.step.includes(ext)) return 'step'
  if (IMPORT_FORMATS.table.includes(ext)) return 'table'
  if (/ISO-10303-21/.test(text.slice(0, 400))) return 'step'
  const t = text.trimStart()
  if (t.startsWith('[') || t.startsWith('{')) return 'table'
  if (/^[^\n]*(name|part)[^\n]*,/i.test(t)) return 'table'
  return null
}

/**
 * input: { text, fileName? , format?: 'step' | 'table' }
 * options (STEP): axis ('auto' | '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z' = direction from nose to tail), origin ('auto' | 'file'),
 *   units ('auto' | 'mm' | 'cm' | 'm' | 'in' | 'ft'), unmatched ('skip' | 'mass'), useGuesses (bool), typeOverrides ({ key: PREFIX | 'IGNORE' }), name
 * options (table): lengthUnit ('mm' default), name, typeOverrides
 */
export function analyzeCad(input, options = {}) {
  const format = input.format ?? detectFormat(input.fileName, input.text)
  if (!format) throw new Error('Cannot tell what this file is. Use a STEP file (.step/.stp) or a parts table (.csv/.json).')
  const plan = format === 'step' ? planFromStep(input.text, options) : planFromTable(input.text, options)
  if (options.name) plan.name = options.name
  else if (input.fileName && (!plan.name || plan.name === 'Imported rocket')) plan.name = input.fileName.replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]+$/, '')
  return plan
}

/** Analyse and build in one go. Returns the build result plus the plan. */
export async function importCad(input, call, options = {}) {
  const plan = analyzeCad(input, options)
  const built = await buildDesign(plan, call, options)
  return { plan, ...built }
}

export const NAMING = { PREFIXES, HINTS, parsePartName, formatPartName, markdown: namingRulesMarkdown }
