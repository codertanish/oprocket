import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
let app: ElectronApplication
let page: Page
const tmp = mkdtempSync(join(tmpdir(), 'oprocket-sec-'))

test.beforeAll(async () => {
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-sec-profile-'))] })
  page = await app.firstWindow()
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})
test.afterAll(async () => { await app?.close(); rmSync(tmp, { recursive: true, force: true }) })

test('window is sandboxed and exposes only the declared API', async () => {
  const r = await page.evaluate(() => ({
    require: typeof (window as any).require, process: typeof (window as any).process, buffer: typeof (window as any).Buffer,
    api: Object.keys((window as any).oprocket).sort()
  }))
  expect(r.require).toBe('undefined')
  expect(r.process).toBe('undefined')
  expect(r.buffer).toBe('undefined')
  expect(r.api).toEqual(['cad', 'clipboard', 'doc', 'engine', 'files', 'onMenu', 'onOpenPath', 'platform', 'setTheme', 'takePendingOpen'])
})

test('the content security policy blocks inline script and remote loads', async () => {
  const blocked = await page.evaluate(() => new Promise<string[]>((resolve) => {
    const seen: string[] = []
    document.addEventListener('securitypolicyviolation', (e) => seen.push(e.violatedDirective))
    ;(window as any).__pwned = false
    const s = document.createElement('script'); s.textContent = 'window.__pwned = true'; document.body.appendChild(s)
    const i = document.createElement('img'); i.src = 'https://example.com/x.png'; document.body.appendChild(i)
    const f = document.createElement('iframe'); f.src = 'https://example.com/'; document.body.appendChild(f)
    const o = document.createElement('object'); o.data = 'https://example.com/'; document.body.appendChild(o)
    setTimeout(() => resolve(seen), 800)
  }))
  expect(await page.evaluate(() => (window as any).__pwned)).toBe(false)
  expect(blocked.some((d) => d.startsWith('script-src'))).toBe(true)
  expect(blocked.some((d) => d.startsWith('img-src'))).toBe(true)
})

test('the page cannot make the engine read or write files it was not given', async () => {
  const secret = join(tmp, 'secret.ork')
  writeFileSync(secret, 'not a rocket')
  const open = await page.evaluate((p) => (window as any).oprocket.engine.call('doc.open', { path: p }).then(() => 'opened', (e: Error) => e.message), secret)
  expect(open).toMatch(/not chosen through the app/)
  const target = join(tmp, 'planted.ork')
  const save = await page.evaluate((p) => (window as any).oprocket.engine.call('doc.save', { docId: 'doc1', path: p }).then(() => 'saved', (e: Error) => e.message), target)
  expect(save).toMatch(/not chosen through the app/)
  expect(existsSync(target)).toBe(false)
  const csv = await page.evaluate((p) => (window as any).oprocket.engine.call('sim.exportCsv', { docId: 'doc1', simId: '1', path: p }).then(() => 'ok', (e: Error) => e.message), join(tmp, 'x.csv'))
  expect(csv).toMatch(/not chosen through the app/)
  // bundled examples were handed out by the app, so they open
  const ex = await page.evaluate(async () => { const l = await (window as any).oprocket.files.examples(); return l[0]?.path as string })
  const ok = await page.evaluate((p) => (window as any).oprocket.engine.call('doc.open', { path: p }).then((d: any) => !!d.docId, () => false), ex)
  expect(ok).toBe(true)
})

test('malformed engine calls and arguments are refused', async () => {
  const bad = await page.evaluate(async () => {
    const api = (window as any).oprocket
    const t = async (f: () => Promise<unknown>) => { try { await f(); return 'accepted' } catch (e) { return 'refused' } }
    return {
      method: await t(() => api.engine.call('../../etc', {})),
      longName: await t(() => api.files.pickSaveAs('x'.repeat(5000))),
      png: await t(() => api.files.savePng('a', 'data:text/html;base64,PHNjcmlwdD4=')),
      exe: await t(() => api.files.saveText('a', 'exe', 'Program', 'MZ')),
      clip: await t(() => api.clipboard.write({ imageDataUrl: 'javascript:alert(1)' }))
    }
  })
  expect(bad).toEqual({ method: 'refused', longName: 'refused', png: 'refused', exe: 'refused', clip: 'refused' })
})

test('the window cannot be navigated away or open new windows', async () => {
  const url = page.url()
  await page.evaluate(() => { location.href = 'https://example.com/' })
  await page.waitForTimeout(800)
  expect(page.url()).toBe(url)
  const before = app.windows().length
  await page.evaluate(() => { window.open('https://example.com/', '_blank'); window.open('file:///C:/Windows/System32/calc.exe') })
  await page.waitForTimeout(800)
  expect(app.windows().length).toBe(before)
})
