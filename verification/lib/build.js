'use strict';
// Programmatic rocket construction through the public bridge API (doc.new + component.add + motors.assign).

const PROP = (n, name) => (n.properties.find((p) => p.name === name) || {}).value;

function findNode(tree, id) { let r = null; (function w(n) { if (n.id === id) r = n; n.children.forEach(w); })(tree); return r; }
function flatten(tree) { const o = []; (function w(n) { o.push(n); n.children.forEach(w); })(tree); return o; }

/** First motor set matching a designation, returns its first motor (digest etc). */
async function findMotor(engine, query, opts = {}) {
  const r = await engine.call('motors.search', { query, limit: 200, ...opts });
  const exact = r.results.find((s) => s.designation.toLowerCase() === query.toLowerCase()) || r.results.find((s) => s.designation.toLowerCase().startsWith(query.toLowerCase())) || r.results[0];
  if (!exact) throw new Error('no motor ' + query);
  return { set: exact, motor: exact.motors[0] };
}

/**
 * Nose + body tube (+ fins) (+ motor mount w/ motor) rocket. All lengths in metres.
 * opts: noseLen, noseShape, radius, bodyLen, fins:{count,rootChord,tipChord,sweep,height}|null, motor: query|null,
 *       mount: true -> InnerTube motor mount, 'body' -> body tube is the mount
 */
async function buildRocket(engine, opts = {}) {
  const o = { noseLen: 0.15, noseShape: 'OGIVE', radius: 0.025, bodyLen: 0.4, fins: { count: 4, rootChord: 0.1, tipChord: 0.05, sweep: 0.05, height: 0.08 }, motor: null, mount: 'inner', delay: undefined, ...opts };
  const d = await engine.call('doc.new');
  const docId = d.docId;
  const rk = await engine.call('rocket.get', { docId });
  const stage = rk.tree.children[0].id;
  const ids = { docId, stage };
  const nose = await engine.call('component.add', { docId, type: 'NoseCone', parentId: stage, properties: { shapeType: o.noseShape, length: o.noseLen, foreRadius: 0, aftRadius: o.radius, thickness: 0.002 } });
  ids.nose = nose.id;
  const body = await engine.call('component.add', { docId, type: 'BodyTube', parentId: stage, properties: { length: o.bodyLen, outerRadius: o.radius, thickness: 0.002 } });
  ids.body = body.id;
  if (o.fins) {
    const f = await engine.call('component.add', { docId, type: 'TrapezoidFinSet', parentId: body.id, properties: { finCount: o.fins.count, rootChord: o.fins.rootChord, tipChord: o.fins.tipChord, sweep: o.fins.sweep, height: o.fins.height, thickness: 0.003, axialMethod: 'BOTTOM', axialOffset: 0 } });
    ids.fins = f.id;
  }
  if (o.parachute !== false) { const p = await engine.call('component.add', { docId, type: 'Parachute', parentId: body.id, properties: { ...(o.parachuteProps || {}) } }); ids.parachute = p.id; }
  let mountId = null;
  if (o.motor) {
    const { motor } = await findMotor(engine, o.motor, o.motorOpts || {});
    ids.motor = motor;
    if (o.mount === 'body') mountId = body.id;
    else {
      const it = await engine.call('component.add', { docId, type: 'InnerTube', parentId: body.id, properties: { outerRadius: o.mountRadius ?? (motor.diameter / 2 + 0.0005), thickness: 0.0005, length: o.mountLen ?? (motor.length + 0.01), axialMethod: 'BOTTOM', axialOffset: 0 } });
      ids.mount = it.id; mountId = it.id;
    }
    const cfg = await engine.call('config.create', { docId });
    ids.configId = cfg.id;
    await engine.call('motors.assign', { docId, mountId, digest: motor.digest, configId: cfg.id, ...(o.delay !== undefined ? { delay: o.delay } : {}) });
  }
  return { ...ids, opts: o };
}

async function configOf(engine, docId) { const c = await engine.call('config.list', { docId }); return c.configs.find((x) => x.selected) || c.configs[0]; }

/** create a simulation on the selected config and return simId */
async function addSim(engine, docId, options = {}) {
  const c = await configOf(engine, docId); // undefined for documents that only have the implicit default configuration
  const s = await engine.call('sim.create', { docId, name: 'verify', ...(c ? { configId: c.id } : {}), options });
  return s.id;
}

module.exports = { PROP, findNode, flatten, findMotor, buildRocket, addSim, configOf };

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
let _tmpN = 0;
function tmpOrk(tag = 'v') {
  const dir = path.join(os.tmpdir(), 'oprocket-verify');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${tag}-${process.pid}-${++_tmpN}.ork`);
}
/**
 * Workaround for BRIDGE BUG #1 (AxialStage.getRelativeToStage() decrements stageNumber on every property read, which corrupts
 * stage activation => zero mass / broken staging after any tree-returning call): save + re-open yields a pristine document.
 * Afterwards only call non-tree-returning methods (stability.compute, sim.*, motors.get, config.list) until all numbers are taken.
 */
async function launder(engine, docId, tag = 'built') {
  const f = tmpOrk(tag);
  await engine.call('doc.save', { docId, path: f });
  const d = await engine.call('doc.open', { path: f });
  return { docId: d.docId, path: f };
}
module.exports.launder = launder;
module.exports.tmpOrk = tmpOrk;
