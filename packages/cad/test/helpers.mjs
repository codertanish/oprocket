// Shared by the tests: a real engine (the OpenRocket core) and the example designs.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(here, '..', '..', '..')
export const EXAMPLES = path.join(REPO, 'examples')
export const FIXTURES = path.join(here, 'fixtures')
const require = createRequire(import.meta.url)
const { EngineClient, resolveJar } = require('../../engine-client/index.js')

export const engineAvailable = () => fs.existsSync(resolveJar())

let client = null
export async function engine() {
  if (!client) {
    client = new EngineClient()
    await client.start()
  }
  return client
}
export async function stopEngine() { if (client) { await client.stop(); client = null } }

export const exampleFiles = () => fs.readdirSync(EXAMPLES).filter((f) => f.endsWith('.ork')).sort()

/** open an example and return { docId, tree } */
export async function openExample(file) {
  const c = await engine()
  const doc = await c.call('doc.open', { path: path.join(EXAMPLES, file) })
  const r = await c.call('rocket.get', { docId: doc.docId })
  return { docId: doc.docId, tree: r.tree }
}

export const prop = (n, k) => n.properties.find((p) => p.name === k)?.value
export const GROUP = new Set(['Rocket', 'AxialStage', 'ParallelStage', 'PodSet'])
export function flatten(n, out = []) { if (!GROUP.has(n.type)) out.push(n); n.children.forEach((c) => flatten(c, out)); return out }
