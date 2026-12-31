'use strict';
// LAYER F - design features that OpenRocket's own dialogs have: instances / pods / clusters, comments, component presets,
// freeform fin points, stage separation and motor ignition. Every feature is exercised through the real EngineClient and,
// where practical, compared with the independent reference harness (verification/reference-harness, ref.FeatureProbe), which
// builds / reads the same designs through the OpenRocket core API directly (no bridge code).
const { test, before, after } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Recorder, assertNoFailures, startEngine, examplePath } = require('../lib/common');
const B = require('../lib/build');

const rec = new Recorder('F', 'design-features');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

const TIGHT = { rel: 1e-9, abs: 1e-12 };
const CALM = { windTurbulenceIntensity: 0, randomSeed: 12345 };
const HARNESS = path.join(__dirname, '..', 'reference-harness', 'build', 'libs', 'reference-harness.jar');

// ------------------------------------------------------------------------------------------------------------------ helpers
/** Run the independent harness (core API only). mode 'build' -> numbers, 'inspect' -> what the core reads from a saved .ork. */
function harness(...args) {
  const r = spawnSync('java', ['-Xss4m', '-Dfile.encoding=UTF-8', '-cp', HARNESS, 'ref.FeatureProbe', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const i = (r.stdout || '').indexOf('@@JSON@@');
  if (r.status !== 0 || i < 0) throw new Error('harness failed: ' + (r.stderr || '').slice(-600) + (r.stdout || '').slice(-300));
  return JSON.parse(r.stdout.slice(i + 8));
}
const inspect = (file) => harness('inspect', file);
const kv = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${v}`);

const prop = (n, name) => (n.properties.find((p) => p.name === name) || {}).value;
const propDef = (n, name) => n.properties.find((p) => p.name === name);
const find = (tree, id) => B.findNode(tree, id);
async function tree(docId) { return (await engine.call('rocket.get', { docId })).tree; }
async function node(docId, id) { return engine.call('component.get', { docId, id }); }
async function rejected(promise) { try { await promise; return null; } catch (e) { return e; } }

/** The reference design (same components / values / setter order as ref.FeatureProbe "build"). */
async function design(o = {}) {
  const docId = (await engine.call('doc.new')).docId;
  const stage = (await engine.call('rocket.get', { docId })).tree.children[0].id;
  const add = async (type, parentId, properties) => (await engine.call('component.add', { docId, type, parentId, properties })).id;
  const ids = { docId, stage };
  ids.nose = await add('NoseCone', stage, { shapeType: 'OGIVE', length: 0.15, foreRadius: 0, aftRadius: 0.025, thickness: 0.002 });
  ids.body = await add('BodyTube', stage, { length: 0.4, outerRadius: 0.025, thickness: 0.002 });
  ids.fins = await add('TrapezoidFinSet', ids.body, { finCount: 4, rootChord: 0.1, tipChord: 0.05, sweep: 0.05, height: 0.08, thickness: 0.003, axialMethod: 'BOTTOM', axialOffset: 0 });
  ids.chute = await add('Parachute', ids.body, {});
  if (o.lug !== undefined) ids.lug = await add('LaunchLug', ids.body, { length: 0.05, outerRadius: 0.005, thickness: 0.001, instanceSeparation: 0.12, ...(o.lug !== 1 ? { instanceCount: o.lug } : {}) });
  if (o.pod !== undefined) {
    ids.pod = await add('PodSet', ids.body, { instanceCount: o.pod, radiusOffset: 0.03 });
    ids.podTube = await add('BodyTube', ids.pod, { length: 0.15, outerRadius: 0.01, thickness: 0.001 });
  }
  if (o.motor) {
    const { motor } = await B.findMotor(engine, o.motor);
    ids.motorInfo = motor;
    ids.mount = await add('InnerTube', ids.body, { outerRadius: motor.diameter / 2 + 0.0005, thickness: 0.0005, length: motor.length + 0.01, axialMethod: 'BOTTOM', axialOffset: 0, ...(o.cluster ? { cluster: o.cluster } : {}) });
    ids.configId = (await engine.call('config.create', { docId })).id;
    await engine.call('motors.assign', { docId, mountId: ids.mount, digest: motor.digest, configId: ids.configId, delay: 3, ...(o.igEvent ? { ignitionEvent: o.igEvent } : {}), ...(o.igDelay !== undefined ? { ignitionDelay: o.igDelay } : {}) });
  }
  return ids;
}

/** Engine numbers for a design (stability at Mach .3 / AOA 0 and, with a motor, the calm flight). */
async function measure(ids) {
  const stab = await engine.call('stability.compute', { docId: ids.docId, ...(ids.configId ? { configId: ids.configId } : {}) });
  const out = { stab };
  if (ids.configId) {
    const s = await engine.call('sim.create', { docId: ids.docId, name: 'f', configId: ids.configId, options: CALM });
    out.run = await engine.call('sim.run', { docId: ids.docId, simId: s.id, maxPoints: 10 });
    await engine.call('sim.delete', { docId: ids.docId, simId: s.id });
  }
  return out;
}

function compareToHarness(group, item, m, h) {
  for (const [ek, hk] of [['cpX', 'cpX'], ['launchCgX', 'launchCgX'], ['launchMass', 'launchMass'], ['burnoutMass', 'burnoutMass'], ['marginCalibers', 'marginCalibers'], ['cnAlpha', 'cnAlpha']]) {
    rec.num(group, item, `stability.${ek} == core`, h.stability[hk], m.stab[ek], TIGHT);
  }
  if (m.run && h.summary) for (const k of ['maxAltitude', 'maxVelocity', 'timeToApogee', 'flightTime']) rec.num(group, item, `flight.${k} == core`, h.summary[k], m.run.summary[k], TIGHT);
}

// ------------------------------------------------------------------------------------------------------------------
test('F1: instanceCount is exposed and writable, matches a core-API build, and changes the physics', async () => {
  const s0 = rec.rows.length;
  // --- launch lug 1 -> 4 on a rocket with a C6
  const ids = await design({ lug: 1, motor: 'C6' });
  const n0 = find(await tree(ids.docId), ids.lug);
  const pd = propDef(n0, 'instanceCount');
  rec.flag('F1 exposure', 'LaunchLug', 'instanceCount present, kind int, writable', !!pd && pd.kind === 'int' && pd.readOnly === false, JSON.stringify(pd));
  rec.flag('F1 exposure', 'LaunchLug', 'no `instances` array while count == 1', n0.instances === undefined, JSON.stringify(n0.instances));
  rec.flag('F1 exposure', 'LaunchLug', 'instanceSeparation / angleOffset / angleMethod are exposed', ['instanceSeparation', 'angleOffset', 'angleMethod', 'radiusMethod'].every((k) => !!propDef(n0, k)), n0.properties.map((p) => p.name).join(','));
  const m1 = await measure(ids);
  compareToHarness('F1 lug x1 vs core', 'LaunchLug x1', m1, harness('build', ...kv({ lug: 1, motor: ids.motorInfo.digest })));

  const set = await engine.call('component.setProperties', { docId: ids.docId, id: ids.lug, properties: { instanceCount: 4 } });
  const n4 = find(set.tree, ids.lug);
  rec.eq('F1 exposure', 'LaunchLug', 'instanceCount reads back 4', 4, prop(n4, 'instanceCount'));
  rec.eq('F1 instances array', 'LaunchLug x4', '`instances` has 4 entries', 4, (n4.instances || []).length);
  const dx = (n4.instances || []).map((i) => i.dx), dy = (n4.instances || []).map((i) => i.dy), dz = (n4.instances || []).map((i) => i.dz);
  for (let i = 0; i < 4; i++) rec.num('F1 instances array', 'LaunchLug x4', `instances[${i}].dx == ${i} * instanceSeparation (0.12 m), dy=dz=0`, i * 0.12, dx[i] ?? NaN, { abs: 1e-12 });
  rec.flag('F1 instances array', 'LaunchLug x4', 'dy, dz are 0 (a line along the body)', dy.every((v) => Math.abs(v) < 1e-12) && dz.every((v) => Math.abs(v) < 1e-12), JSON.stringify({ dy, dz }));
  rec.flag('F1 instances array', 'LaunchLug x4', 'node geometry unchanged (still a box of the same length)', n4.geometry.kind === 'box' && Math.abs(n4.geometry.length - n0.geometry.length) < 1e-15, JSON.stringify(n4.geometry));
  const m4 = await measure(ids);
  compareToHarness('F1 lug x4 vs core', 'LaunchLug x4', m4, harness('build', ...kv({ lug: 4, motor: ids.motorInfo.digest })));
  rec.flag('F1 physics', 'LaunchLug 1 -> 4', 'launch mass increases', m4.stab.launchMass > m1.stab.launchMass, `${m1.stab.launchMass} -> ${m4.stab.launchMass}`);
  rec.flag('F1 physics', 'LaunchLug 1 -> 4', 'apogee decreases (more mass + drag)', m4.run.summary.maxAltitude < m1.run.summary.maxAltitude, `${m1.run.summary.maxAltitude} -> ${m4.run.summary.maxAltitude}`);
  rec.flag('F1 physics', 'LaunchLug 1 -> 4', 'CG moves (stability margin changes)', m4.stab.marginCalibers !== m1.stab.marginCalibers, `${m1.stab.marginCalibers} -> ${m4.stab.marginCalibers}`);

  // idempotent / back to 1
  await engine.call('component.setProperties', { docId: ids.docId, id: ids.lug, properties: { instanceCount: 1 } });
  const back = await measure(ids);
  rec.num('F1 physics', 'LaunchLug 4 -> 1', 'launch mass back to the x1 value (bit identical)', m1.stab.launchMass, back.stab.launchMass, TIGHT);
  rec.num('F1 physics', 'LaunchLug 4 -> 1', 'apogee back to the x1 value (bit identical)', m1.run.summary.maxAltitude, back.run.summary.maxAltitude, TIGHT);

  // save / reopen keeps the count (read by the independent harness)
  await engine.call('component.setProperties', { docId: ids.docId, id: ids.lug, properties: { instanceCount: 3 } });
  const f = B.tmpOrk('f1');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const lugRef = inspect(f).components.find((c) => c.type === 'LaunchLug');
  rec.eq('F1 save', 'LaunchLug', 'core reads instanceCount 3 from the saved .ork', 3, lugRef.instanceCount);
  const d2 = await engine.call('doc.open', { path: f });
  rec.eq('F1 save', 'LaunchLug', 'reopened design reports instanceCount 3', 3, prop(find(await tree(d2.docId), B.flatten(await tree(d2.docId)).find((n) => n.type === 'LaunchLug').id), 'instanceCount'));
  // engine instance positions == core getComponentLocations
  const nn = B.flatten(await tree(ids.docId)).find((n) => n.type === 'LaunchLug');
  (lugRef.locations || []).forEach((l, i) => {
    rec.num('F1 instances array', 'LaunchLug x3 vs core', `locations[${i}] x`, l[0], nn.instances[i].x, TIGHT);
    rec.num('F1 instances array', 'LaunchLug x3 vs core', `locations[${i}] y`, l[1], nn.instances[i].y, { abs: 1e-12 });
  });

  // validation: nothing changes on a bad value
  const before = JSON.stringify(find(await tree(ids.docId), ids.lug).properties);
  for (const bad of [0, -2, 1.5, 100000, 'many']) {
    const e = await rejected(engine.call('component.setProperties', { docId: ids.docId, id: ids.lug, properties: { instanceCount: bad, length: 0.07 } }));
    rec.flag('F1 validation', `instanceCount=${JSON.stringify(bad)}`, 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  }
  rec.eq('F1 validation', 'LaunchLug', 'design untouched after the rejected edits (even the valid `length` in the same call)', before, JSON.stringify(find(await tree(ids.docId), ids.lug).properties));
  // fin sets use finCount, instanceCount is not duplicated there
  const fnode = find(await tree(ids.docId), ids.fins);
  rec.flag('F1 exposure', 'TrapezoidFinSet', 'finCount exposed, instanceCount NOT duplicated', !!propDef(fnode, 'finCount') && !propDef(fnode, 'instanceCount'), fnode.properties.map((p) => p.name).join(','));
  const e2 = await rejected(engine.call('component.setProperties', { docId: ids.docId, id: ids.fins, properties: { instanceCount: 3 } }));
  rec.flag('F1 exposure', 'TrapezoidFinSet', 'instanceCount edit rejected (-32602) - use finCount', !!e2 && e2.code === -32602, e2 ? e2.code : 'accepted');
  // fin node with 4 fins carries 4 instances
  rec.eq('F1 instances array', 'TrapezoidFinSet x4', 'fins report 4 instances (dx,dy,dz present)', [4, true], [(fnode.instances || []).length, fnode.instances && fnode.instances[1] && 'dx' in fnode.instances[1] && 'dy' in fnode.instances[1] && 'dz' in fnode.instances[1]]);
  // every type with an instance count exposes it
  for (const type of ['RailButton', 'CenteringRing', 'Bulkhead', 'PodSet', 'ParallelStage']) {
    const parent = type === 'ParallelStage' ? ids.body : ids.body;
    let id;
    try { id = (await engine.call('component.add', { docId: ids.docId, type, parentId: parent })).id; } catch (e) { rec.flag('F1 exposure', type, 'can be added', false, e.message); continue; }
    const nd = find(await tree(ids.docId), id);
    const p = propDef(nd, 'instanceCount');
    rec.flag('F1 exposure', type, 'instanceCount present, writable', !!p && !p.readOnly, p ? JSON.stringify(p) : 'missing');
    const after = await engine.call('component.setProperties', { docId: ids.docId, id, properties: { instanceCount: 3 } });
    rec.eq('F1 exposure', type, 'set to 3 reads back 3', 3, prop(find(after.tree, id), 'instanceCount'));
    await engine.call('component.remove', { docId: ids.docId, id });
  }
  await engine.call('doc.close', { docId: d2.docId });
  assertNoFailures(rec, s0);
});

test('F2: a pod set with 3 instances on a body tube matches the core and draws 3 instances', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ pod: 1, motor: 'C6' });
  const m1 = await measure(ids);
  compareToHarness('F2 pod x1 vs core', 'PodSet x1', m1, harness('build', ...kv({ pod: 1, motor: ids.motorInfo.digest })));
  const set = await engine.call('component.setProperties', { docId: ids.docId, id: ids.pod, properties: { instanceCount: 3 } });
  const podNode = find(set.tree, ids.pod);
  const tubeNode = find(set.tree, ids.podTube);
  rec.eq('F2 pods', 'PodSet', 'pod set node has 3 instances', 3, (podNode.instances || []).length);
  rec.eq('F2 pods', 'pod body tube', 'child of the pod set inherits the 3 instances (3 locations)', 3, (tubeNode.instances || []).length);
  const r = (podNode.instances || []).map((i) => Math.hypot(i.y, i.z));
  rec.flag('F2 pods', 'PodSet', 'all pods sit at the same radius from the rocket axis (> body radius)', r.length === 3 && r.every((v) => Math.abs(v - r[0]) < 1e-9) && r[0] > 0.025, JSON.stringify(r));
  const ang = (podNode.instances || []).map((i) => Math.atan2(i.z, i.y));
  const gaps = [1, 2].map((i) => ((ang[i] - ang[i - 1]) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI));
  rec.flag('F2 pods', 'PodSet', 'pods are 120 degrees apart', gaps.every((g) => Math.abs(g - 2 * Math.PI / 3) < 1e-9), JSON.stringify(gaps));
  rec.flag('F2 pods', 'PodSet', 'dx,dy,dz are offsets from instance 0', Math.abs(podNode.instances[0].dx) + Math.abs(podNode.instances[0].dy) + Math.abs(podNode.instances[0].dz) === 0 && Math.abs(podNode.instances[1].dy - (podNode.instances[1].y - podNode.instances[0].y)) < 1e-12, JSON.stringify(podNode.instances.slice(0, 2)));
  const m3 = await measure(ids);
  compareToHarness('F2 pod x3 vs core', 'PodSet x3', m3, harness('build', ...kv({ pod: 3, motor: ids.motorInfo.digest })));
  rec.flag('F2 physics', 'PodSet 1 -> 3', 'mass up, apogee down', m3.stab.launchMass > m1.stab.launchMass && m3.run.summary.maxAltitude < m1.run.summary.maxAltitude, `${m1.stab.launchMass}/${m1.run.summary.maxAltitude} -> ${m3.stab.launchMass}/${m3.run.summary.maxAltitude}`);
  // angle/radius options of the pod set are exposed and writable
  for (const k of ['angleOffset', 'angleMethod', 'radiusMethod', 'radiusOffset']) rec.flag('F2 pods', 'PodSet', `${k} exposed and writable`, !!propDef(podNode, k) && !propDef(podNode, k).readOnly, JSON.stringify(propDef(podNode, k)));
  const ao = await engine.call('component.setProperties', { docId: ids.docId, id: ids.pod, properties: { angleOffset: Math.PI / 6 } });
  rec.num('F2 pods', 'PodSet', 'angleOffset write (radians) reads back', Math.PI / 6, prop(find(ao.tree, ids.pod), 'angleOffset'), TIGHT);
  // independent read of the saved file
  const f = B.tmpOrk('f2');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f).components.find((c) => c.type === 'PodSet');
  rec.eq('F2 save', 'PodSet', 'core reads 3 instances and 3 distinct locations from the saved file', [3, 3], [ref.instanceCount, (ref.locations || []).length]);
  const live = find(await tree(ids.docId), ids.pod);
  (ref.locations || []).forEach((l, i) => ['x', 'y', 'z'].forEach((ax, k) => rec.num('F2 pods', 'PodSet vs core', `instance ${i} ${ax}`, l[k], live.instances[i][ax], { abs: 1e-9, rel: 1e-9 })));
  assertNoFailures(rec, s0);
});

test('F3: cluster configurations (InnerTube `cluster`) match the core and persist', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ motor: 'C6' });
  const n = find(await tree(ids.docId), ids.mount);
  const cd = propDef(n, 'cluster');
  rec.flag('F3 exposure', 'InnerTube', '`cluster` is an enum with the 14 OpenRocket configurations, writable', !!cd && cd.kind === 'enum' && !cd.readOnly && cd.options.length === 14 && ['single', 'double', '3-ring', '4-star', '9-star'].every((o) => cd.options.includes(o)), JSON.stringify(cd));
  rec.eq('F3 exposure', 'InnerTube', 'default cluster is single', 'single', cd.value);
  rec.flag('F3 exposure', 'InnerTube', 'instanceCount is exposed read-only (derived from the cluster)', !!propDef(n, 'instanceCount') && propDef(n, 'instanceCount').readOnly === true, JSON.stringify(propDef(n, 'instanceCount')));
  rec.flag('F3 exposure', 'InnerTube', 'clusterScale / clusterRotation kept', !!propDef(n, 'clusterScale') && !!propDef(n, 'clusterRotation'), '');
  const m1 = await measure(ids);
  compareToHarness('F3 single vs core', 'C6 single', m1, harness('build', ...kv({ motor: ids.motorInfo.digest })));
  const counts = { single: 1, double: 2, '3-ring': 3, '4-ring': 4, '5-star': 6, '9-grid': 9, '6-ring': 6 };
  for (const [name, count] of Object.entries(counts)) {
    const set = await engine.call('component.setProperties', { docId: ids.docId, id: ids.mount, properties: { cluster: name } });
    const nn = find(set.tree, ids.mount);
    rec.eq('F3 cluster', name, 'cluster reads back and instanceCount == cluster size', [name, count], [prop(nn, 'cluster'), prop(nn, 'instanceCount')]);
    const cl = await engine.call('config.list', { docId: ids.docId });
    const mo = cl.configs.find((c) => c.id === ids.configId).motors[0];
    rec.eq('F3 cluster', name, 'config.list motorCount == cluster size', count, mo.motorCount);
  }
  await engine.call('component.setProperties', { docId: ids.docId, id: ids.mount, properties: { cluster: '3-ring' } });
  const m3 = await measure(ids);
  compareToHarness('F3 3-ring vs core', 'C6 3-ring', m3, harness('build', ...kv({ motor: ids.motorInfo.digest, cluster: '3-ring' })));
  rec.flag('F3 physics', '3-ring vs single', 'three motors: launch mass and apogee increase', m3.stab.launchMass > m1.stab.launchMass && m3.run.summary.maxAltitude > m1.run.summary.maxAltitude, `${m1.stab.launchMass}/${m1.run.summary.maxAltitude} -> ${m3.stab.launchMass}/${m3.run.summary.maxAltitude}`);
  rec.flag('F3 physics', '3-ring', 'node reports 3 instances for drawing', (find(await tree(ids.docId), ids.mount).instances || []).length === 3, '');
  const before = JSON.stringify(find(await tree(ids.docId), ids.mount).properties);
  for (const [bad, props] of [['bogus', { cluster: 'bogus' }], ['instanceCount', { instanceCount: 3 }]]) {
    const e = await rejected(engine.call('component.setProperties', { docId: ids.docId, id: ids.mount, properties: { ...props, clusterScale: 1.7 } }));
    rec.flag('F3 validation', bad, 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  }
  rec.eq('F3 validation', 'InnerTube', 'design untouched after the rejected edits', before, JSON.stringify(find(await tree(ids.docId), ids.mount).properties));
  const f = B.tmpOrk('f3');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f).components.find((c) => c.type === 'InnerTube');
  rec.eq('F3 save', 'InnerTube', 'core reads cluster 3-ring from the saved file', '3-ring', ref.cluster);
  // clusterScale / rotation round trip as before
  const sr = await engine.call('component.setProperties', { docId: ids.docId, id: ids.mount, properties: { clusterScale: 1.5, clusterRotation: 0.3 } });
  rec.num('F3 exposure', 'InnerTube', 'clusterScale write', 1.5, prop(find(sr.tree, ids.mount), 'clusterScale'), TIGHT);
  rec.num('F3 exposure', 'InnerTube', 'clusterRotation write (rad)', 0.3, prop(find(sr.tree, ids.mount), 'clusterRotation'), TIGHT);
  assertNoFailures(rec, s0);
});

test('F4: comments on every component and the rocket; designer / revision / kitName are writable; all persisted', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ lug: 2 });
  const t = await tree(ids.docId);
  const root = t;
  const all = B.flatten(t);
  rec.flag('F4 exposure', 'every component', '`comment` (string, writable) is exposed on all components incl. the rocket', all.every((n) => { const p = propDef(n, 'comment'); return p && p.kind === 'string' && !p.readOnly; }), all.filter((n) => !propDef(n, 'comment')).map((n) => n.type).join(','));
  for (const k of ['designer', 'revision', 'kitName']) rec.flag('F4 exposure', 'Rocket', `${k} string, writable`, !!propDef(root, k) && !propDef(root, k).readOnly, JSON.stringify(propDef(root, k)));
  const text = 'Built by me\nline two — "quotes", ünïcødé & <tags>';
  await engine.call('component.setProperties', { docId: ids.docId, id: root.id, properties: { comment: 'Rocket comment ' + text, designer: 'Ada Lovelace', revision: 'rev 7', kitName: 'Kit & Kaboodle' } });
  await engine.call('component.setProperties', { docId: ids.docId, id: ids.body, properties: { comment: text } });
  await engine.call('component.setProperties', { docId: ids.docId, id: ids.fins, properties: { comment: 'fin note' } });
  const t2 = await tree(ids.docId);
  rec.eq('F4 write', 'Rocket', 'designer / revision / kitName read back', ['Ada Lovelace', 'rev 7', 'Kit & Kaboodle'], [prop(t2, 'designer'), prop(t2, 'revision'), prop(t2, 'kitName')]);
  rec.eq('F4 write', 'BodyTube', 'comment reads back (newlines, quotes, unicode intact)', text, prop(find(t2, ids.body), 'comment'));
  const f = B.tmpOrk('f4');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f);
  rec.eq('F4 save', 'Rocket', 'core reads the rocket comment + designer from the saved file', ['Rocket comment ' + text, 'Ada Lovelace'], [ref.comment, ref.designer]);
  rec.eq('F4 save', 'BodyTube / fins', 'core reads the component comments from the saved file', [text, 'fin note'], [ref.components.find((c) => c.type === 'BodyTube').comment, ref.components.find((c) => c.type === 'TrapezoidFinSet').comment]);
  const d2 = await engine.call('doc.open', { path: f });
  const t3 = await tree(d2.docId);
  rec.eq('F4 save', 'reopened', 'comments, designer, revision, kitName survive save + open', ['Rocket comment ' + text, 'rev 7', 'Kit & Kaboodle', text], [prop(t3, 'comment'), prop(t3, 'revision'), prop(t3, 'kitName'), prop(B.flatten(t3).find((n) => n.type === 'BodyTube'), 'comment')]);
  await engine.call('doc.close', { docId: d2.docId });
  assertNoFailures(rec, s0);
});

test('F5: component presets - list, filter, apply (dimensions follow the preset), clear, persist', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ lug: 1 });
  const body0 = find(await tree(ids.docId), ids.body);
  rec.eq('F5 node', 'BodyTube', '`preset` is null on a plain component', null, body0.preset);

  const list = await engine.call('component.presets', { docId: ids.docId, id: ids.body, query: 'BT-60', manufacturer: 'Estes', limit: 5 });
  rec.flag('F5 list', 'BodyTube BT-60', 'returns <= limit presets, totalMatches >= returned, manufacturers list', list.presets.length > 0 && list.presets.length <= 5 && list.totalMatches >= list.presets.length && list.manufacturers.includes('Estes') && list.presetType === 'BODY_TUBE', JSON.stringify({ n: list.presets.length, total: list.totalMatches, mf: list.manufacturers.slice(0, 5), type: list.presetType }));
  rec.flag('F5 list', 'BodyTube BT-60', 'every entry has presetId/manufacturer/partNo/description/type + dimensions in metres', list.presets.every((p) => p.presetId && p.manufacturer === 'Estes' && /BT-60/.test(p.partNo) && p.type === 'BODY_TUBE' && p.outerDiameter > 0.04 && p.outerDiameter < 0.043 && p.innerDiameter > 0 && p.length > 0), JSON.stringify(list.presets[0]));
  const ids5 = new Set(list.presets.map((p) => p.presetId));
  rec.eq('F5 list', 'BodyTube BT-60', 'presetIds are unique', list.presets.length, ids5.size);
  const again = await engine.call('component.presets', { docId: ids.docId, id: ids.body, query: 'BT-60', manufacturer: 'Estes', limit: 5 });
  rec.eq('F5 list', 'BodyTube BT-60', 'presetId is stable between calls', list.presets.map((p) => p.presetId), again.presets.map((p) => p.presetId));
  const other = await engine.call('component.presets', { docId: ids.docId, id: ids.body, query: 'bt-60 18', manufacturer: 'estes' });
  rec.flag('F5 list', 'BodyTube', 'query is case-insensitive and all words must match (part number / description)', other.totalMatches > 0 && other.totalMatches < list.totalMatches + 500 && other.presets.every((p) => /18/.test(p.description + p.partNo)), String(other.totalMatches));
  const none = await engine.call('component.presets', { docId: ids.docId, id: ids.body, query: 'zzzz-no-such-tube' });
  rec.eq('F5 list', 'BodyTube', 'no match -> empty list', [0, 0], [none.presets.length, none.totalMatches]);
  const lim = await engine.call('component.presets', { docId: ids.docId, id: ids.body, limit: 3 });
  rec.eq('F5 list', 'BodyTube', 'limit is honoured and totalMatches counts all', [3, true], [lim.presets.length, lim.totalMatches > 100]);

  // apply: dimensions follow the preset
  const pre = list.presets[0];
  const ap = await engine.call('component.applyPreset', { docId: ids.docId, id: ids.body, presetId: pre.presetId });
  const b1 = find(ap.tree, ids.body);
  rec.eq('F5 apply', 'BodyTube', 'rocket.get shape + same component id returned', [ids.body, true], [ap.id, !!ap.tree && !!ap.summary]);
  rec.num('F5 apply', pre.partNo, 'outerRadius == preset.outerDiameter / 2', pre.outerDiameter / 2, prop(b1, 'outerRadius'), TIGHT);
  rec.num('F5 apply', pre.partNo, 'innerRadius == preset.innerDiameter / 2', pre.innerDiameter / 2, prop(b1, 'innerRadius'), TIGHT);
  rec.num('F5 apply', pre.partNo, 'length == preset.length', pre.length, prop(b1, 'length'), TIGHT);
  rec.eq('F5 apply', pre.partNo, 'material == preset material', pre.material, prop(b1, 'material'));
  rec.eq('F5 apply', pre.partNo, 'node.preset identifies the part', { presetId: pre.presetId, manufacturer: pre.manufacturer, partNo: pre.partNo }, { presetId: b1.preset && b1.preset.presetId, manufacturer: b1.preset && b1.preset.manufacturer, partNo: b1.preset && b1.preset.partNo });
  const cur = await engine.call('component.presets', { docId: ids.docId, id: ids.body, limit: 1 });
  rec.eq('F5 apply', pre.partNo, 'component.presets.current mirrors node.preset', pre.presetId, cur.current && cur.current.presetId);
  // an edit of a preset-defining dimension drops the preset link (core behaviour)
  const ed = await engine.call('component.setProperties', { docId: ids.docId, id: ids.body, properties: { outerRadius: 0.03 } });
  rec.eq('F5 apply', pre.partNo, 'changing the diameter clears the preset (OpenRocket semantics)', null, find(ed.tree, ids.body).preset);

  // save / reopen keeps the preset link: read by the core
  await engine.call('component.applyPreset', { docId: ids.docId, id: ids.body, presetId: pre.presetId });
  const f = B.tmpOrk('f5');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f).components.find((c) => c.type === 'BodyTube');
  rec.eq('F5 save', pre.partNo, 'core reads the preset (manufacturer, part no, digest) from the saved file', [pre.manufacturer, pre.partNo, pre.presetId], [ref.presetManufacturer, ref.presetPartNo, ref.presetDigest]);
  const d2 = await engine.call('doc.open', { path: f });
  rec.eq('F5 save', pre.partNo, 'reopened node.preset.partNo', pre.partNo, (B.flatten(await tree(d2.docId)).find((n) => n.type === 'BodyTube').preset || {}).partNo);
  await engine.call('doc.close', { docId: d2.docId });

  // clear
  const cl = await engine.call('component.clearPreset', { docId: ids.docId, id: ids.body });
  const b2 = find(cl.tree, ids.body);
  rec.eq('F5 clear', 'BodyTube', 'preset cleared, dimensions kept', [null, true], [b2.preset, Math.abs(prop(b2, 'outerRadius') - pre.outerDiameter / 2) < 1e-12]);

  // nose cone / parachute / launch lug / transition apply tests
  const nose = (await engine.call('component.presets', { docId: ids.docId, id: ids.nose, manufacturer: 'Estes', limit: 1 })).presets[0];
  const na = find((await engine.call('component.applyPreset', { docId: ids.docId, id: ids.nose, presetId: nose.presetId })).tree, ids.nose);
  rec.num('F5 apply', 'NoseCone ' + nose.partNo, 'aftRadius == aftOuterDiameter / 2', nose.aftOuterDiameter / 2, prop(na, 'aftRadius'), TIGHT);
  rec.num('F5 apply', 'NoseCone ' + nose.partNo, 'length == preset.length', nose.length, prop(na, 'length'), TIGHT);
  if (nose.shape) rec.eq('F5 apply', 'NoseCone ' + nose.partNo, 'shapeType == preset shape', nose.shape, prop(na, 'shapeType'));
  const chute = (await engine.call('component.presets', { docId: ids.docId, id: ids.chute, manufacturer: 'Estes', limit: 1 })).presets[0];
  const ca = find((await engine.call('component.applyPreset', { docId: ids.docId, id: ids.chute, presetId: chute.presetId })).tree, ids.chute);
  rec.num('F5 apply', 'Parachute ' + chute.partNo, 'diameter == preset.diameter', chute.diameter, prop(ca, 'diameter'), TIGHT);
  const lug = (await engine.call('component.presets', { docId: ids.docId, id: ids.lug, limit: 1 })).presets[0];
  const la = find((await engine.call('component.applyPreset', { docId: ids.docId, id: ids.lug, presetId: lug.presetId })).tree, ids.lug);
  rec.num('F5 apply', 'LaunchLug ' + lug.partNo, 'outerRadius == outerDiameter / 2', lug.outerDiameter / 2, prop(la, 'outerRadius'), TIGHT);
  rec.num('F5 apply', 'LaunchLug ' + lug.partNo, 'length == preset.length', lug.length, prop(la, 'length'), TIGHT);

  // every preset-capable type has a catalogue and its first parts apply
  for (const type of ['Transition', 'Streamer', 'InnerTube', 'TubeCoupler', 'Bulkhead', 'CenteringRing', 'EngineBlock', 'RailButton', 'TubeFinSet', 'Parachute']) {
    const parent = type === 'Transition' ? ids.stage : ids.body;
    const id = (await engine.call('component.add', { docId: ids.docId, type, parentId: parent })).id;
    const pl = await engine.call('component.presets', { docId: ids.docId, id, limit: 4 });
    rec.flag('F5 catalogue', type, 'has presets and the first ones apply', pl.presets.length > 0 && pl.manufacturers.length > 0, `${pl.presetType} ${pl.totalMatches}`);
    for (const p of pl.presets.slice(0, 2)) {
      const e = await rejected(engine.call('component.applyPreset', { docId: ids.docId, id, presetId: p.presetId }));
      rec.flag('F5 catalogue', `${type} ${p.partNo}`, 'applies without error', !e, e ? e.message : '');
    }
    await engine.call('component.remove', { docId: ids.docId, id });
  }

  // errors
  let e = await rejected(engine.call('component.applyPreset', { docId: ids.docId, id: ids.body, presetId: 'deadbeef' }));
  rec.flag('F5 errors', 'unknown presetId', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  e = await rejected(engine.call('component.applyPreset', { docId: ids.docId, id: ids.body, presetId: nose.presetId }));
  rec.flag('F5 errors', 'nose cone preset on a body tube', 'rejected with -32602 (wrong preset type)', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  e = await rejected(engine.call('component.presets', { docId: ids.docId, id: ids.fins }));
  rec.flag('F5 errors', 'TrapezoidFinSet', 'component without presets -> -32004', !!e && e.code === -32004, e ? e.code + ' ' + e.message : 'accepted');
  e = await rejected(engine.call('component.applyPreset', { docId: ids.docId, id: 'nope', presetId: pre.presetId }));
  rec.flag('F5 errors', 'unknown component', 'rejected with -32002', !!e && e.code === -32002, e ? String(e.code) : 'accepted');
  assertNoFailures(rec, s0);
});

test('F6: freeform fin points - convert, read, write, validate, round trip', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ motor: 'C6' });
  const fp0 = await engine.call('component.finPoints', { docId: ids.docId, id: ids.fins });
  rec.eq('F6 read', 'TrapezoidFinSet', 'freeform:false, 4 points starting at the origin, metres', [false, 4, 0, 0], [fp0.freeform, fp0.points.length, fp0.points[0].x, fp0.points[0].y]);
  const geo0 = find(await tree(ids.docId), ids.fins).geometry.points;
  rec.eq('F6 read', 'TrapezoidFinSet', 'finPoints == node.geometry.points', geo0, fp0.points.map((p) => [p.x, p.y]));
  let e = await rejected(engine.call('component.setFinPoints', { docId: ids.docId, id: ids.fins, points: fp0.points }));
  rec.flag('F6 errors', 'setFinPoints on a trapezoidal set', 'rejected with -32602 (convert first)', !!e && e.code === -32602 && /convertToFreeform/.test(e.message), e ? e.message : 'accepted');
  e = await rejected(engine.call('component.finPoints', { docId: ids.docId, id: ids.body }));
  rec.flag('F6 errors', 'finPoints on a body tube', 'rejected with -32602', !!e && e.code === -32602, e ? String(e.code) : 'accepted');

  const mBefore = await measure(ids);
  const before = find(await tree(ids.docId), ids.fins);
  const cv = await engine.call('component.convertToFreeform', { docId: ids.docId, id: ids.fins });
  const fin = find(cv.tree, cv.id);
  rec.flag('F6 convert', 'TrapezoidFinSet', 'returns rocket.get shape + the new id (+ oldId)', !!cv.tree && !!cv.summary && !!cv.id && !!cv.oldId, `${cv.id} <- ${cv.oldId}`);
  rec.eq('F6 convert', 'FreeformFinSet', 'type is FreeformFinSet, same parent, same index, 4 fins', [ 'FreeformFinSet', ids.body, 4, true], [fin.type, B.flatten(cv.tree).find((n) => n.children.some((c) => c.id === cv.id)).id, prop(fin, 'finCount'), B.flatten(cv.tree).find((n) => n.id === ids.body).children.findIndex((c) => c.id === cv.id) === B.flatten(await tree(ids.docId)).find((n) => n.id === ids.body).children.findIndex((c) => c.id === cv.id)]);
  rec.num('F6 convert', 'FreeformFinSet', 'absX unchanged', before.absX, fin.absX, TIGHT);
  rec.eq('F6 convert', 'FreeformFinSet', 'outline geometry unchanged', before.geometry.points, fin.geometry.points);
  rec.num('F6 convert', 'FreeformFinSet', 'mass unchanged', before.mass, fin.mass, TIGHT);
  const mConv = await measure({ ...ids, fins: cv.id });
  compareToHarness('F6 convert', 'conversion does not change physics', { stab: mConv.stab, run: mConv.run }, { stability: mBefore.stab, summary: mBefore.run.summary });
  e = await rejected(engine.call('component.convertToFreeform', { docId: ids.docId, id: cv.id }));
  rec.flag('F6 errors', 'convert twice', 'rejected with -32004', !!e && e.code === -32004, e ? String(e.code) : 'accepted');
  rec.eq('F6 read', 'FreeformFinSet', 'freeform: true', true, (await engine.call('component.finPoints', { docId: ids.docId, id: cv.id })).freeform);

  // write a new outline (bigger fin) and read it back
  const want = [{ x: 0, y: 0 }, { x: 0.02, y: 0.09 }, { x: 0.09, y: 0.09 }, { x: 0.1, y: 0.04 }, { x: 0.11, y: 0 }];
  const ok = await engine.call('component.setFinPoints', { docId: ids.docId, id: cv.id, points: want });
  rec.flag('F6 write', 'FreeformFinSet', 'returns rocket.get shape + the resulting points', !!ok.tree && !!ok.summary && ok.points.length === 5, '');
  const rd = (await engine.call('component.finPoints', { docId: ids.docId, id: cv.id })).points;
  want.forEach((w, i) => { rec.num('F6 write', 'FreeformFinSet', `point ${i}.x round trip`, w.x, rd[i].x, TIGHT); rec.num('F6 write', 'FreeformFinSet', `point ${i}.y round trip`, w.y, rd[i].y, TIGHT); });
  const fin2 = find(await tree(ids.docId), cv.id);
  rec.num('F6 write', 'FreeformFinSet', 'node.geometry follows the points (span, root chord = last x)', 0.11, fin2.geometry.points[4][0], TIGHT);
  const mNew = await measure({ ...ids, fins: cv.id });
  rec.flag('F6 write', 'FreeformFinSet', 'bigger fin raises CNalpha and moves the CP', mNew.stab.cnAlpha > mConv.stab.cnAlpha && mNew.stab.cpX !== mConv.stab.cpX, `${mConv.stab.cpX}/${mConv.stab.cnAlpha} -> ${mNew.stab.cpX}/${mNew.stab.cnAlpha}`);
  // array-pair form is accepted too
  const ok2 = await engine.call('component.setFinPoints', { docId: ids.docId, id: cv.id, points: want.map((p) => [p.x, p.y]) });
  rec.eq('F6 write', 'FreeformFinSet', '[[x,y],...] form accepted', 5, ok2.points.length);

  // invalid outlines are rejected, the design (points AND physics) is unchanged
  const snap = JSON.stringify((await engine.call('component.finPoints', { docId: ids.docId, id: cv.id })).points);
  const snapStab = (await measure({ ...ids, fins: cv.id })).stab;
  const bad = {
    'self-intersecting bow-tie': [{ x: 0, y: 0 }, { x: 0.1, y: 0.05 }, { x: 0, y: 0.05 }, { x: 0.1, y: 0 }],
    'only two points': [{ x: 0, y: 0 }, { x: 0.1, y: 0 }],
    'one point': [{ x: 0, y: 0 }],
    'empty': [],
    'NaN-like string coordinate': [{ x: 0, y: 0 }, { x: 'a', y: 1 }, { x: 1, y: 2 }],
    'missing y': [{ x: 0, y: 0 }, { x: 0.05 }, { x: 0.1, y: 0 }],
    'last point not aft of first (zero root chord)': [{ x: 0, y: 0 }, { x: 0.05, y: 0.05 }, { x: 0, y: 0 }],
    'reversed (last point forward of first)': [{ x: 0, y: 0 }, { x: -0.05, y: 0.05 }, { x: -0.1, y: 0 }],
    'absurdly large (> 2.5 m)': [{ x: 0, y: 0 }, { x: 0.05, y: 3 }, { x: 0.1, y: 0 }],
    'not an array': 'nope',
    'null': null,
  };
  for (const [name, pts] of Object.entries(bad)) {
    const er = await rejected(engine.call('component.setFinPoints', { docId: ids.docId, id: cv.id, points: pts }));
    rec.flag('F6 invalid', name, 'rejected with -32602 and a message', !!er && er.code === -32602 && er.message.length > 5, er ? er.code + ' ' + er.message : 'accepted');
  }
  rec.eq('F6 invalid', 'all of the above', 'fin points unchanged afterwards', snap, JSON.stringify((await engine.call('component.finPoints', { docId: ids.docId, id: cv.id })).points));
  const afterStab = (await measure({ ...ids, fins: cv.id })).stab;
  rec.num('F6 invalid', 'all of the above', 'stability CP unchanged afterwards (bit identical)', snapStab.cpX, afterStab.cpX, TIGHT);
  rec.num('F6 invalid', 'all of the above', 'launch mass unchanged afterwards', snapStab.launchMass, afterStab.launchMass, TIGHT);

  // save / reopen: the core reads the same outline
  const f = B.tmpOrk('f6');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f).components.find((c) => c.type === 'FreeformFinSet');
  const live = (await engine.call('component.finPoints', { docId: ids.docId, id: cv.id })).points;
  rec.eq('F6 save', 'FreeformFinSet', 'core reads a freeform fin with 5 points', 5, (ref.finPoints || []).length);
  (ref.finPoints || []).forEach((p, i) => { rec.num('F6 save', 'FreeformFinSet vs core', `point ${i}.x`, p[0], live[i].x, TIGHT); rec.num('F6 save', 'FreeformFinSet vs core', `point ${i}.y`, p[1], live[i].y, TIGHT); });
  const d2 = await engine.call('doc.open', { path: f });
  const ff = B.flatten(await tree(d2.docId)).find((n) => n.type === 'FreeformFinSet');
  const ff2 = (await engine.call('component.finPoints', { docId: d2.docId, id: ff.id })).points;
  rec.eq('F6 save', 'reopened FreeformFinSet', 'finPoints identical after save + open', live, ff2);
  await engine.call('doc.close', { docId: d2.docId });

  // elliptical sets convert too
  const el = (await engine.call('component.add', { docId: ids.docId, type: 'EllipticalFinSet', parentId: ids.body })).id;
  const ec = await engine.call('component.convertToFreeform', { docId: ids.docId, id: el });
  const ep = (await engine.call('component.finPoints', { docId: ids.docId, id: ec.id })).points;
  rec.flag('F6 convert', 'EllipticalFinSet', 'converts; the outline keeps its many points', find(ec.tree, ec.id).type === 'FreeformFinSet' && ep.length > 8, String(ep.length));
  assertNoFailures(rec, s0);
});

test('F7: stage separation (config.list / config.setSeparation) - affects the flight, isolated per configuration, persisted', async () => {
  const s0 = rec.rows.length;
  const file = examplePath('Two stage high power rocket.ork');
  const d = await engine.call('doc.open', { path: file });
  const docId = d.docId;
  let cl = await engine.call('config.list', { docId });
  const cfg = cl.configs[0], cfg2 = cl.configs[1];
  rec.flag('F7 list', 'two stage example', 'each config lists exactly one separation (the booster, stage 1) with all fields', cl.configs.every((c) => c.separations.length === 1 && ['stageId', 'stageName', 'stageNumber', 'event', 'delay', 'altitude', 'eventOptions'].every((k) => k in c.separations[0])), JSON.stringify(cfg.separations));
  const sep = cfg.separations[0];
  rec.flag('F7 list', 'Booster', 'event is an enum name from eventOptions; options contain the documented set', sep.eventOptions.includes(sep.event) && ['UPPER_IGNITION', 'EJECTION', 'BURNOUT', 'LAUNCH', 'NEVER', 'IGNITION', 'APOGEE', 'ALTITUDE_ASCENDING', 'ALTITUDE_DESCENDING'].every((o) => sep.eventOptions.includes(o)), JSON.stringify(sep.eventOptions));
  rec.flag('F7 list', 'labels', 'config.list carries human readable labels for both enums', !!cl.separationEventLabels.UPPER_IGNITION && !!cl.ignitionLabels.AUTOMATIC, JSON.stringify([cl.separationEventLabels.UPPER_IGNITION, cl.ignitionLabels.AUTOMATIC]));
  rec.flag('F7 list', 'Booster', 'stageId is a real component id (stage 1), stageNumber 1', !!find(await tree(docId), sep.stageId) && sep.stageNumber === 1, JSON.stringify(sep));
  const orig2 = JSON.stringify(cfg2.separations);

  const sims = await engine.call('sim.list', { docId });
  const simId = sims.simulations[0].id;
  await engine.call('sim.setOptions', { docId, simId, options: CALM });
  const flight = async () => {
    const r = await engine.call('sim.run', { docId, simId, maxPoints: 10 });
    const ev = r.branches[0].events;
    return { r, apogee: r.summary.maxAltitude, sepT: (ev.find((x) => x.type === 'STAGE_SEPARATION') || {}).time, burnT: (ev.find((x) => x.type === 'BURNOUT') || {}).time, branches: r.branches.length };
  };
  const base = await flight();
  rec.flag('F7 flight', 'baseline', 'separation happens at the first burnout (BURNOUT + 0 s)', Math.abs(base.sepT - base.burnT) < 0.06, `${base.burnT} / ${base.sepT}`);
  const set = await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'BURNOUT', delay: 2 });
  rec.flag('F7 set', 'setSeparation', 'returns rocket.get shape + the updated config', !!set.tree && !!set.summary && set.config.id === cfg.id, '');
  rec.eq('F7 set', 'Booster', 'config.separations reflects the edit', ['BURNOUT', 2], [set.config.separations[0].event, set.config.separations[0].delay]);
  const f2 = await flight();
  rec.flag('F7 flight', 'BURNOUT + 2 s', 'separation moves 2 s after burnout', Math.abs(f2.sepT - (f2.burnT + 2)) < 0.06, `${f2.burnT} -> ${f2.sepT}`);
  rec.flag('F7 flight', 'BURNOUT + 2 s', 'apogee changes (the sustainer is carried longer)', Math.abs(f2.apogee - base.apogee) > 5, `${base.apogee} -> ${f2.apogee}`);
  const cl2 = await engine.call('config.list', { docId });
  rec.eq('F7 isolation', 'other config', 'the other flight configuration keeps its own separation event', orig2, JSON.stringify(cl2.configs[1].separations));
  // event only keeps delay; delay only keeps event
  const ev2 = await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'EJECTION' });
  rec.eq('F7 set', 'event only', 'delay is kept when only the event is given', ['EJECTION', 2], [ev2.config.separations[0].event, ev2.config.separations[0].delay]);
  const dl = await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'BURNOUT', delay: 0.5 });
  rec.eq('F7 set', 'delay', 'set again', ['BURNOUT', 0.5], [dl.config.separations[0].event, dl.config.separations[0].delay]);
  const alt = await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'ALTITUDE_ASCENDING', altitude: 120, delay: 0 });
  rec.eq('F7 set', 'altitude event', 'altitude is settable', ['ALTITUDE_ASCENDING', 120], [alt.config.separations[0].event, alt.config.separations[0].altitude]);
  const fa = await flight();
  rec.flag('F7 flight', 'ALTITUDE_ASCENDING 120 m', 'separation happens at a different time than burnout (altitude rule honoured)', fa.sepT !== undefined && Math.abs(fa.sepT - fa.burnT) > 0.1, `${fa.burnT} / ${fa.sepT}`);
  const nv = await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'NEVER', delay: 3 });
  rec.eq('F7 set', 'NEVER', 'delay forced to 0 like the Swing dialog', ['NEVER', 0], [nv.config.separations[0].event, nv.config.separations[0].delay]);
  const fn = await flight();
  rec.eq('F7 flight', 'NEVER', 'no STAGE_SEPARATION event any more', undefined, fn.sepT);
  await engine.call('config.setSeparation', { docId, configId: cfg.id, stageId: sep.stageId, event: 'BURNOUT', delay: 2 });
  const ready = await flight();

  // validation
  const snapCfg = JSON.stringify((await engine.call('config.list', { docId })).configs);
  const top = B.flatten(await tree(docId)).find((n) => n.type === 'AxialStage' && prop(n, 'stageNumber') === 0);
  const bads = [
    ['bad event', { stageId: sep.stageId, event: 'SOMETIMES' }],
    ['negative delay', { stageId: sep.stageId, event: 'BURNOUT', delay: -1 }],
    ['string delay', { stageId: sep.stageId, delay: 'soon' }],
    ['nothing to change', { stageId: sep.stageId }],
    ['first stage has no separation', { stageId: top.id, event: 'BURNOUT' }],
    ['not a stage', { stageId: B.flatten(await tree(docId)).find((n) => n.type === 'BodyTube').id, event: 'BURNOUT' }],
  ];
  for (const [name, p] of bads) {
    const er = await rejected(engine.call('config.setSeparation', { docId, configId: cfg.id, ...p }));
    rec.flag('F7 invalid', name, 'rejected with -32602', !!er && er.code === -32602, er ? er.code + ' ' + er.message : 'accepted');
  }
  let er = await rejected(engine.call('config.setSeparation', { docId, configId: 'no-such-config', stageId: sep.stageId, event: 'BURNOUT' }));
  rec.flag('F7 invalid', 'unknown config', 'rejected with -32005', !!er && er.code === -32005, er ? String(er.code) : 'accepted');
  rec.eq('F7 invalid', 'all of the above', 'configurations untouched afterwards', snapCfg, JSON.stringify((await engine.call('config.list', { docId })).configs));

  // save / reopen
  const out = B.tmpOrk('f7');
  await engine.call('doc.save', { docId, path: out });
  const ref = inspect(out);
  const refStage = ref.components.find((c) => c.separations);
  const refSep = Object.fromEntries(refStage.separations.map((s) => [s.configId, [s.event, s.delay]]));
  const live = (await engine.call('config.list', { docId })).configs;
  for (const c of live) rec.eq('F7 save', c.name, 'core reads the same (event, delay) from the saved file', [c.separations[0].event, c.separations[0].delay], refSep[c.id]);
  const d2 = await engine.call('doc.open', { path: out });
  const reopened = (await engine.call('config.list', { docId: d2.docId })).configs;
  rec.eq('F7 save', 'reopened', 'config.list separations identical after save + open', live.map((c) => c.separations.map((s) => [s.event, s.delay, s.altitude])), reopened.map((c) => c.separations.map((s) => [s.event, s.delay, s.altitude])));
  const s2 = await engine.call('sim.list', { docId: d2.docId });
  await engine.call('sim.setOptions', { docId: d2.docId, simId: s2.simulations[0].id, options: CALM });
  const rr = await engine.call('sim.run', { docId: d2.docId, simId: s2.simulations[0].id, maxPoints: 10 });
  rec.num('F7 save', 'reopened', 'calm apogee after save + open == apogee before (bit identical)', ready.apogee, rr.summary.maxAltitude, TIGHT);
  await engine.call('doc.close', { docId: d2.docId });
  await engine.call('doc.close', { docId });
  assertNoFailures(rec, s0);
});

test('F8: motor ignition (config.list / motors.assign / motors.setIgnition) matches the core, preserves motor + delay, persists', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ motor: 'C6' });
  let cl = await engine.call('config.list', { docId: ids.docId });
  let mo = cl.configs.find((c) => c.id === ids.configId).motors[0];
  rec.flag('F8 list', 'C6', 'motor entry has ignitionEvent, ignitionDelay, ignitionOverridden, ignitionOptions', mo.ignitionEvent === 'AUTOMATIC' && mo.ignitionDelay === 0 && mo.ignitionOverridden === false && ['AUTOMATIC', 'LAUNCH', 'EJECTION_CHARGE', 'BURNOUT', 'NEVER'].every((o) => mo.ignitionOptions.includes(o)), JSON.stringify(mo));
  const base = await measure(ids);
  compareToHarness('F8 ignition default vs core', 'C6 AUTOMATIC/0', base, harness('build', ...kv({ motor: ids.motorInfo.digest })));
  const mInfo = { motor: mo.motor, delay: mo.delay, plugged: mo.plugged, digest: mo.digest, mountId: mo.mountId };

  const si = await engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.mount, configId: ids.configId, event: 'LAUNCH', delay: 1 });
  const mo1 = si.config.motors[0];
  rec.eq('F8 setIgnition', 'C6', 'returns rocket.get shape + config; ignition updated', [true, 'LAUNCH', 1, true], [!!si.tree && !!si.summary, mo1.ignitionEvent, mo1.ignitionDelay, mo1.ignitionOverridden]);
  rec.eq('F8 setIgnition', 'C6', 'motor, digest and ejection delay preserved', mInfo, { motor: mo1.motor, delay: mo1.delay, plugged: mo1.plugged, digest: mo1.digest, mountId: mo1.mountId });
  const m1 = await measure(ids);
  compareToHarness('F8 ignition LAUNCH+1 s vs core', 'C6 LAUNCH/1 s', m1, harness('build', ...kv({ motor: ids.motorInfo.digest, igEvent: 'LAUNCH', igDelay: 1 })));
  rec.flag('F8 flight', 'LAUNCH + 1 s', 'apogee is reached ~1 s later than with immediate ignition', Math.abs((m1.run.summary.timeToApogee - base.run.summary.timeToApogee) - 1) < 0.15, `${base.run.summary.timeToApogee} -> ${m1.run.summary.timeToApogee}`);
  const ignT = m1.run.branches[0].events.find((x) => x.type === 'IGNITION').time;
  rec.flag('F8 flight', 'LAUNCH + 1 s', 'IGNITION event is at t = 1 s', Math.abs(ignT - 1) < 0.06, String(ignT));

  // only the delay / only the event keep the other
  let r = await engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.mount, configId: ids.configId, delay: 0.25 });
  rec.eq('F8 setIgnition', 'delay only', 'event kept', ['LAUNCH', 0.25], [r.config.motors[0].ignitionEvent, r.config.motors[0].ignitionDelay]);
  r = await engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.mount, configId: ids.configId, event: 'BURNOUT' });
  rec.eq('F8 setIgnition', 'event only', 'delay kept', ['BURNOUT', 0.25], [r.config.motors[0].ignitionEvent, r.config.motors[0].ignitionDelay]);
  // configId optional -> selected configuration
  const sel = (await engine.call('config.list', { docId: ids.docId })).configs.find((c) => c.selected);

  // re-assigning the motor does not reset the chosen ignition ...
  const other = await B.findMotor(engine, 'B6');
  await engine.call('motors.assign', { docId: ids.docId, mountId: ids.mount, digest: other.motor.digest, configId: ids.configId, delay: 4 });
  mo = (await engine.call('config.list', { docId: ids.docId })).configs.find((c) => c.id === ids.configId).motors[0];
  rec.eq('F8 assign', 'swap C6 -> B6', 'new motor, ejection delay 4, ignition kept (BURNOUT / 0.25)', ['B6', 4, 'BURNOUT', 0.25], [mo.motor, mo.delay, mo.ignitionEvent, mo.ignitionDelay]);
  // ... and assign can set it explicitly
  await engine.call('motors.assign', { docId: ids.docId, mountId: ids.mount, digest: ids.motorInfo.digest, configId: ids.configId, delay: 3, ignitionEvent: 'LAUNCH', ignitionDelay: 1 });
  mo = (await engine.call('config.list', { docId: ids.docId })).configs.find((c) => c.id === ids.configId).motors[0];
  rec.eq('F8 assign', 'assign with ignition', 'ignitionEvent / ignitionDelay honoured', ['C6', 3, 'LAUNCH', 1], [mo.motor, mo.delay, mo.ignitionEvent, mo.ignitionDelay]);
  const m2 = await measure(ids);
  rec.num('F8 assign', 'assign with ignition', 'apogee identical to setIgnition(LAUNCH, 1)', m1.run.summary.maxAltitude, m2.run.summary.maxAltitude, TIGHT);

  // plugged delay survives setIgnition
  await engine.call('motors.assign', { docId: ids.docId, mountId: ids.mount, digest: ids.motorInfo.digest, configId: ids.configId, delay: 'plugged' });
  r = await engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.mount, configId: ids.configId, event: 'LAUNCH', delay: 0.5 });
  rec.eq('F8 setIgnition', 'plugged motor', 'stays plugged (delay null, plugged true)', [null, true], [r.config.motors[0].delay, r.config.motors[0].plugged]);
  await engine.call('motors.assign', { docId: ids.docId, mountId: ids.mount, digest: ids.motorInfo.digest, configId: ids.configId, delay: 3, ignitionEvent: 'LAUNCH', ignitionDelay: 1 });

  // validation: nothing changes
  const snap = JSON.stringify((await engine.call('config.list', { docId: ids.docId })).configs);
  const bads = [
    ['bad event', { event: 'WHENEVER' }], ['negative delay', { delay: -1 }], ['non numeric delay', { delay: 'x' }], ['nothing given', {}],
  ];
  for (const [name, p] of bads) {
    const er = await rejected(engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.mount, configId: ids.configId, ...p }));
    rec.flag('F8 invalid', name, 'rejected with -32602', !!er && er.code === -32602, er ? er.code + ' ' + er.message : 'accepted');
  }
  let er = await rejected(engine.call('motors.assign', { docId: ids.docId, mountId: ids.mount, digest: other.motor.digest, configId: ids.configId, ignitionEvent: 'WHENEVER' }));
  rec.flag('F8 invalid', 'assign with bad ignitionEvent', 'rejected with -32602', !!er && er.code === -32602, er ? er.code + ' ' + er.message : 'accepted');
  er = await rejected(engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.body, configId: ids.configId, event: 'LAUNCH' }));
  rec.flag('F8 invalid', 'setIgnition on a mount without a motor', 'rejected with -32004', !!er && er.code === -32004, er ? String(er.code) : 'accepted');
  er = await rejected(engine.call('motors.setIgnition', { docId: ids.docId, mountId: ids.nose, configId: ids.configId, event: 'LAUNCH' }));
  rec.flag('F8 invalid', 'setIgnition on a nose cone', 'rejected with -32004', !!er && er.code === -32004, er ? String(er.code) : 'accepted');
  rec.eq('F8 invalid', 'all of the above', 'configurations untouched afterwards', snap, JSON.stringify((await engine.call('config.list', { docId: ids.docId })).configs));
  void sel;

  // save / reopen
  const f = B.tmpOrk('f8');
  await engine.call('doc.save', { docId: ids.docId, path: f });
  const ref = inspect(f).components.find((c) => c.type === 'InnerTube');
  const rm = ref.motors.find((m) => m.configId === ids.configId);
  rec.eq('F8 save', 'C6', 'core reads motor, ejection delay and ignition (LAUNCH, 1 s) from the saved file', ['C6', 3, 'LAUNCH', 1], [rm.motor, rm.ejectionDelay, rm.ignitionEvent, rm.ignitionDelay]);
  const d2 = await engine.call('doc.open', { path: f });
  const m3 = (await engine.call('config.list', { docId: d2.docId })).configs.find((c) => c.id === ids.configId).motors[0];
  rec.eq('F8 save', 'reopened', 'config.list ignition identical after save + open', ['LAUNCH', 1, 3], [m3.ignitionEvent, m3.ignitionDelay, m3.delay]);
  await engine.call('doc.close', { docId: d2.docId });

  // two stage example: delay the sustainer ignition behind booster burnout
  const d3 = await engine.call('doc.open', { path: examplePath('Two stage high power rocket.ork') });
  const docId = d3.docId;
  const cfg = (await engine.call('config.list', { docId })).configs[0];
  const sus = cfg.motors.find((m) => /Sustainer/i.test(m.mountName));
  const sims = await engine.call('sim.list', { docId });
  await engine.call('sim.setOptions', { docId, simId: sims.simulations[0].id, options: CALM });
  const run = async () => { const x = await engine.call('sim.run', { docId, simId: sims.simulations[0].id, maxPoints: 10 }); const ev = x.branches[0].events; return { ig: ev.filter((e) => e.type === 'IGNITION').map((e) => e.time), burn: (ev.find((e) => e.type === 'BURNOUT') || {}).time, apogee: x.summary.maxAltitude }; };
  const b0 = await run();
  const sr = await engine.call('motors.setIgnition', { docId, mountId: sus.mountComponentId, configId: cfg.id, delay: 0.5 });
  const sm = sr.config.motors.find((m) => /Sustainer/i.test(m.mountName));
  rec.eq('F8 two stage', 'sustainer', 'event kept (BURNOUT), delay 0.5, motor + ejection delay preserved', [sus.ignitionEvent, 0.5, sus.motor, sus.delay], [sm.ignitionEvent, sm.ignitionDelay, sm.motor, sm.delay]);
  const b1 = await run();
  rec.flag('F8 two stage', 'sustainer', 'sustainer ignition moves from booster burnout to burnout + 0.5 s', b0.ig.length >= 2 && b1.ig.length >= 2 && Math.abs((b1.ig[1] - b0.ig[1]) - 0.5) < 0.06, `${JSON.stringify(b0.ig)} -> ${JSON.stringify(b1.ig)}`);
  const out = B.tmpOrk('f8b');
  await engine.call('doc.save', { docId, path: out });
  const rr = inspect(out).components.filter((c) => c.motors).flatMap((c) => c.motors.map((m) => ({ mount: c.name, ...m })));
  const rsus = rr.find((m) => /Sustainer/i.test(m.mount) && m.configId === cfg.id);
  rec.eq('F8 two stage', 'saved file', 'core reads the sustainer ignition (BURNOUT, 0.5)', ['BURNOUT', 0.5], [rsus.ignitionEvent, rsus.ignitionDelay]);
  await engine.call('doc.close', { docId });
  assertNoFailures(rec, s0);
});

test('F9: property coverage - config-dialog fields of all catalog types are exposed', async () => {
  const s0 = rec.rows.length;
  const ids = await design({ motor: 'C6' });
  const cat = (await engine.call('component.catalog')).types.map((t) => t.type);
  rec.eq('F9 catalogue', 'component.catalog', '22 addable types', 22, cat.length); // catalog lists 22 incl. Sleeve; keep the count explicit so a change is noticed
  // type -> properties its OpenRocket dialog has (beyond the generic ones)
  const need = {
    NoseCone: ['shapeType', 'shapeParameter', 'clipped', 'length', 'foreRadius', 'aftRadius', 'thickness', 'filled', 'aftShoulderRadius', 'aftShoulderLength', 'aftShoulderThickness', 'aftShoulderCapped', 'finish', 'material', 'comment'],
    Transition: ['shapeType', 'shapeParameter', 'foreRadius', 'aftRadius', 'thickness', 'foreShoulderRadius', 'aftShoulderRadius', 'finish', 'material', 'comment'],
    BodyTube: ['outerRadius', 'innerRadius', 'thickness', 'length', 'motorMount', 'motorOverhang', 'finish', 'material', 'comment'],
    TrapezoidFinSet: ['finCount', 'rootChord', 'tipChord', 'sweep', 'height', 'thickness', 'crossSection', 'cantAngle', 'baseRotation', 'filletRadius', 'filletMaterial', 'tabHeight', 'tabLength', 'tabOffset', 'tabOffsetMethod', 'axialMethod', 'axialOffset', 'angleOffset', 'finish', 'material', 'comment'],
    EllipticalFinSet: ['finCount', 'length', 'height', 'thickness', 'crossSection', 'cantAngle', 'filletRadius', 'filletMaterial', 'tabHeight', 'finish', 'material'],
    FreeformFinSet: ['finCount', 'thickness', 'crossSection', 'cantAngle', 'tabHeight', 'tabLength', 'filletRadius', 'filletMaterial', 'material'],
    TubeFinSet: ['finCount', 'outerRadius', 'thickness', 'length', 'finish', 'material'],
    LaunchLug: ['outerRadius', 'innerRadius', 'thickness', 'length', 'instanceCount', 'instanceSeparation', 'angleOffset', 'finish', 'material'],
    RailButton: ['outerDiameter', 'innerDiameter', 'baseHeight', 'flangeHeight', 'screwHeight', 'totalHeight', 'instanceCount', 'instanceSeparation', 'angleOffset', 'finish', 'material'],
    InnerTube: ['outerRadius', 'innerRadius', 'length', 'cluster', 'clusterScale', 'clusterRotation', 'motorMount', 'motorOverhang', 'radialPosition', 'radialDirection', 'material'],
    TubeCoupler: ['outerRadius', 'innerRadius', 'length', 'radialPosition', 'radialDirection', 'material'],
    CenteringRing: ['outerRadius', 'innerRadius', 'length', 'instanceCount', 'instanceSeparation', 'radialPosition', 'material'],
    Bulkhead: ['outerRadius', 'length', 'instanceCount', 'material'],
    EngineBlock: ['outerRadius', 'innerRadius', 'length', 'material'],
    Parachute: ['diameter', 'cD', 'cDAutomatic', 'lineCount', 'lineLength', 'lineMaterial', 'material', 'deployEvent', 'deployAltitude', 'deployDelay', 'radialPosition'],
    Streamer: ['stripLength', 'stripWidth', 'cD', 'cDAutomatic', 'material', 'deployEvent', 'deployAltitude', 'deployDelay'],
    ShockCord: ['cordLength', 'material', 'radialPosition'],
    MassComponent: ['componentMass', 'massComponentType', 'radius', 'length', 'radialPosition', 'radialDirection'],
    Sleeve: ['outerRadius', 'innerRadius', 'length', 'material'],
    PodSet: ['instanceCount', 'angleOffset', 'angleMethod', 'radiusMethod', 'radiusOffset'],
    ParallelStage: ['instanceCount', 'angleOffset', 'angleMethod', 'radiusMethod', 'radiusOffset'],
    AxialStage: ['stageNumber', 'comment'],
  };
  const generic = ['name', 'comment', 'overrideMass', 'overrideCGX', 'overrideCD', 'massOverridden', 'cGOverridden', 'cDOverridden', 'subcomponentsOverriddenMass', 'subcomponentsOverriddenCG', 'subcomponentsOverriddenCD'];
  for (const type of cat) {
    const parent = ['AxialStage', 'ParallelStage', 'PodSet'].includes(type) ? (type === 'AxialStage' ? undefined : ids.body) : (['NoseCone', 'Transition', 'BodyTube'].includes(type) ? ids.stage : ids.body);
    let id;
    try { id = (await engine.call('component.add', { docId: ids.docId, type, ...(parent ? { parentId: parent } : {}) })).id; } catch (e) { rec.flag('F9 add', type, 'can be added', false, e.message); continue; }
    const nd = await node(ids.docId, id);
    const names = new Set(nd.properties.map((p) => p.name));
    const missing = [...(need[type] || []), ...generic].filter((k) => !names.has(k));
    rec.flag('F9 coverage', type, 'all dialog fields exposed', missing.length === 0, 'missing: ' + missing.join(','));
    rec.flag('F9 coverage', type, 'node has `preset` (null or object)', 'preset' in nd, '');
    const cm = propDef(nd, 'comment');
    rec.flag('F9 coverage', type, 'comment is a writable string', !!cm && cm.kind === 'string' && !cm.readOnly, JSON.stringify(cm));
  }
  const rootNode = await tree(ids.docId);
  rec.flag('F9 coverage', 'Rocket', 'designer / revision / kitName / comment / referenceType / customReferenceLength exposed', ['designer', 'revision', 'kitName', 'comment', 'referenceType', 'customReferenceLength'].every((k) => !!propDef(rootNode, k)), '');
  // fillet / shroud-line materials are enums with the database options and writable
  const fm = propDef(find(await tree(ids.docId), ids.fins), 'filletMaterial');
  rec.flag('F9 coverage', 'fins', 'filletMaterial is an enum with options', !!fm && fm.kind === 'enum' && fm.options.length > 3 && !fm.readOnly, JSON.stringify(fm && fm.options.slice(0, 3)));
  const pick = fm.options.find((o) => o !== fm.value);
  const sm = await engine.call('component.setProperties', { docId: ids.docId, id: ids.fins, properties: { filletMaterial: pick } });
  rec.eq('F9 coverage', 'fins', 'filletMaterial write reads back', pick, prop(find(sm.tree, ids.fins), 'filletMaterial'));
  const lm = propDef(find(await tree(ids.docId), ids.chute), 'lineMaterial');
  const lpick = lm.options.find((o) => o !== lm.value);
  const sl = await engine.call('component.setProperties', { docId: ids.docId, id: ids.chute, properties: { lineMaterial: lpick } });
  rec.eq('F9 coverage', 'parachute', 'lineMaterial write reads back', lpick, prop(find(sl.tree, ids.chute), 'lineMaterial'));
  const e = await rejected(engine.call('component.setProperties', { docId: ids.docId, id: ids.chute, properties: { lineMaterial: 'unobtainium' } }));
  rec.flag('F9 coverage', 'parachute', 'unknown lineMaterial rejected (-32602)', !!e && e.code === -32602, e ? String(e.code) : 'accepted');
  assertNoFailures(rec, s0);
});
