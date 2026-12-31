'use strict';
// LAYER G - security: design files are untrusted input. A hostile .ork must not read local files, fetch URLs, hang the engine, or crash it.
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Recorder, assertNoFailures, startEngine, examplePath } = require('../lib/common');
const { readOrkXml } = require('../lib/zip');

const rec = new Recorder('G', 'security');
let engine, dir, base;
before(async () => {
  engine = await startEngine();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oprocket-sec-'));
  base = readOrkXml(examplePath('A simple model rocket.ork'));
});
after(async () => { rec.flush(); fs.rmSync(dir, { recursive: true, force: true }); if (engine) await engine.stop(); });

const withDoctype = (xml, doctype, nameRef) =>
  xml.replace(/^(<\?xml[^>]*\?>)/, `$1\n${doctype}`).replace(/<name>[^<]*<\/name>/, `<name>${nameRef}</name>`);
const attempt = async (file) => {
  try { const d = await engine.call('doc.open', { path: file }); return { ok: true, name: d.name, json: JSON.stringify(d) }; }
  catch (e) { return { ok: false, error: e.message }; }
};

test('G1: an external entity pointing at a local file is not resolved (XXE)', async () => {
  const secret = path.join(dir, 'secret.txt');
  fs.writeFileSync(secret, 'TOP-SECRET-12345');
  const f = path.join(dir, 'xxe.ork');
  fs.writeFileSync(f, withDoctype(base, `<!DOCTYPE r [<!ENTITY x SYSTEM "${new URL('file:///' + secret.replace(/\\/g, '/')).href}">]>`, '&x;'));
  const r = await attempt(f);
  rec.flag('xxe', 'file entity', 'secret not exposed', !JSON.stringify(r).includes('TOP-SECRET'), r.ok ? r.name : r.error);
  assertNoFailures(rec);
});

test('G2: an external DTD / parameter entity over http is not fetched', async () => {
  const f = path.join(dir, 'dtd.ork');
  fs.writeFileSync(f, withDoctype(base, '<!DOCTYPE r SYSTEM "http://127.0.0.1:9/evil.dtd">', 'x'));
  const r = await attempt(f);
  rec.flag('xxe', 'external dtd', 'refused or ignored without a network fetch', !r.ok || r.name === 'x', r.ok ? r.name : r.error);
  assertNoFailures(rec);
});

test('G3: an entity-expansion bomb ("billion laughs") fails fast and the engine survives', async () => {
  let dtd = '<!DOCTYPE r [<!ENTITY a0 "lol">';
  for (let i = 1; i <= 10; i++) dtd += `<!ENTITY a${i} "${`&a${i - 1};`.repeat(10)}">`;
  dtd += ']>';
  const f = path.join(dir, 'bomb.ork');
  fs.writeFileSync(f, withDoctype(base, dtd, '&a10;'));
  const t0 = Date.now();
  const r = await attempt(f);
  rec.flag('dos', 'billion laughs', 'rejected in under 20 s', !r.ok && Date.now() - t0 < 20000, r.ok ? 'opened' : r.error.slice(0, 120));
  const again = await attempt(examplePath('A simple model rocket.ork'));
  rec.flag('dos', 'billion laughs', 'engine still serves requests afterwards', again.ok, again.ok ? again.name : again.error);
  assertNoFailures(rec);
});

test('G4: garbage, empty and truncated files give a clean error, not a crash', async () => {
  const cases = { empty: Buffer.alloc(0), junk: Buffer.from('this is not a rocket'), truncated: fs.readFileSync(examplePath('A simple model rocket.ork')).subarray(0, 300) };
  for (const [k, buf] of Object.entries(cases)) {
    const f = path.join(dir, `${k}.ork`);
    fs.writeFileSync(f, buf);
    const r = await attempt(f);
    rec.flag('robustness', k, 'rejected with an error message', !r.ok && r.error.length > 0, r.ok ? 'opened' : r.error.slice(0, 100));
  }
  const again = await attempt(examplePath('A simple model rocket.ork'));
  rec.flag('robustness', 'after garbage', 'engine still serves requests', again.ok, again.ok ? again.name : again.error);
  assertNoFailures(rec);
});

test('G5: a missing path and a directory are errors, and unknown methods are refused', async () => {
  rec.flag('robustness', 'missing file', 'error', !(await attempt(path.join(dir, 'nope.ork'))).ok, '');
  rec.flag('robustness', 'directory', 'error', !(await attempt(dir)).ok, '');
  let unknown = false;
  try { await engine.call('system.exec', { cmd: 'calc' }); } catch { unknown = true; }
  rec.flag('robustness', 'unknown method', 'error', unknown, '');
  assertNoFailures(rec);
});
