import { test, expect } from '@playwright/test'
import { buyLinks, safeUrl, toCsv, toJson, toMarkdown, type BomRow } from '../src/renderer/src/lib/bom'

const row = (o: Partial<BomRow>): BomRow => ({
  key: 'k', category: 'Hardware', name: 'Part', type: 'Custom part', qty: 1, dims: '', material: '', manufacturer: '', partNo: '', url: '', notes: '', custom: true, massEach: null, ...o
})

test('only web links are followed or exported', () => {
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'file:///C:/Windows/win.ini', 'data:text/html,<script>', 'vbscript:x', 'https://user:pw@evil.example/', '//evil', 'not a url', '']) {
    expect(safeUrl(bad), bad).toBe('')
  }
  expect(safeUrl(' https://www.thrustcurve.org/ ')).toBe('https://www.thrustcurve.org/')
  const r = row({ url: 'javascript:alert(1)' })
  expect(buyLinks(r).every((l) => /^https:\/\//.test(l.href))).toBe(true)
  expect(buyLinks(r).some((l) => l.id === 'saved')).toBe(false)
  expect(toJson('x', [r], 'metric' as never)).not.toMatch(/javascript:/)
  expect(toCsv([r])).not.toMatch(/javascript:/)
  expect(toMarkdown('x', [r])).not.toMatch(/javascript:/)
})

test('CSV cells that a spreadsheet would run as formulas are defused, ordinary values are untouched', () => {
  const csv = toCsv([row({ name: '=HYPERLINK("http://evil","click")', notes: '+1+1', material: '@SUM(A1)', dims: '-5', manufacturer: '\t=1', qty: 3 }), row({ name: 'Nose cone, balsa', notes: 'line\nbreak "quoted"' })])
  const lines = csv.split('\n')
  expect(lines[1].startsWith("Hardware,\"'=HYPERLINK(")).toBe(true)
  expect(csv).toContain("'+1+1")
  expect(csv).toContain("'@SUM(A1)")
  expect(csv).toContain("'\t=1")
  expect(csv).toMatch(/,-5,/) // a plain negative number stays a number
  expect(csv).toContain('"Nose cone, balsa"')
  expect(csv).toContain('"line\nbreak ""quoted"""')
})

test('Markdown cells cannot break out of the table or inject links', () => {
  const md = toMarkdown('r', [row({ name: 'a | b\n[x](http://evil)', notes: '<img src=x>' })])
  const line = md.split('\n').find((l) => l.startsWith('| 1 |'))!
  expect(line.split(/(?<!\\)\|/).length).toBe(6) // 4 cells + the two outer pipes
  expect(line).not.toContain('\n')
  expect(line).toContain('\\[x\\]')
  expect(line).toContain('\\<img')
})
