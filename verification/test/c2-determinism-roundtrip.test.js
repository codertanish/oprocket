'use strict';
// LAYER C (part 2): C6 determinism / seeds, C7 save->open round trip.
const { test, before, after } = require('node:test');
const path = require('node:path');
const { Recorder, assertNoFailures, startEngine, examplePath } = require('../lib/common');
const B = require('../lib/build');
const { snapshot, diff } = require('../lib/snap');

const rec = new Recorder('C', 'determinism-roundtrip');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

const CALM = { windSpeedAverage: 0, windSpeedDeviation: 0, windTurbulenceIntensity: 0 };
const FILE = examplePath('A simple model rocket.ork');
const FILE2 = examplePath('Two stage high power rocket.ork');

async function freshRun(file, simIndex, opts, runs = 1) {
  const doc = await engine.call('doc.open', { path: file });
  const list = await engine.call('sim.list', { docId: doc.docId });
  const simId = list.simulations[simIndex].id;
  if (opts) await engine.call('sim.setOptions', { docId: doc.docId, simId, options: opts });
  let r;
  for (let i = 0; i < runs; i++) r = await engine.call('sim.run', { docId: doc.docId, simId, maxPoints: 1000000 });
  await engine.call('doc.close', { docId: doc.docId });
  return r;
}
function sig(run) {
  const b = run.branches[0];
  return { sum: run.summary, n: b.points, alt: b.data.altitude, t: b.data.time, ev: b.events.map((e) => e.type + '@' + e.time) };
}
function identical(a, b) {
  const x = sig(a), y = sig(b);
  return JSON.stringify(x.sum) === JSON.stringify(y.sum) && x.n === y.n && JSON.stringify(x.ev) === JSON.stringify(y.ev) && x.alt.every((v, i) => v === y.alt[i]);
}

test('C6a: calm wind, fixed seed => bit-identical results across fresh loads (and across reruns in one doc)', async () => {
  const s0 = rec.rows.length;
  for (const [file, idx] of [[FILE, 3], [FILE2, 0]]) {
    const o = { ...CALM, randomSeed: 4242 };
    const a = await freshRun(file, idx, o), b = await freshRun(file, idx, o);
    rec.flag('C6 determinism', `${path.basename(file)} sim${idx} calm seed 4242`, 'two fresh loads give bit-identical summary/events/series', identical(a, b), `apogee ${a.summary.maxAltitude} vs ${b.summary.maxAltitude}`);
    const c = await freshRun(file, idx, o, 3);
    rec.flag('C6 determinism', `${path.basename(file)} sim${idx} calm seed 4242`, '3 reruns in the same doc == fresh run', identical(a, c), '');
  }
  assertNoFailures(rec, s0);
});

test('C6b: calm wind, different seeds => different results (seed reaches the solver)', async () => {
  const s0 = rec.rows.length;
  const a = await freshRun(FILE, 3, { ...CALM, randomSeed: 1 }), b = await freshRun(FILE, 3, { ...CALM, randomSeed: 2 });
  rec.flag('C6 seeds', 'A simple model rocket sim3 calm', 'seed 1 vs seed 2 give different series (pitch/yaw jitter)', !identical(a, b), `apogee ${a.summary.maxAltitude} vs ${b.summary.maxAltitude}`);
  rec.num('C6 seeds', 'A simple model rocket sim3 calm', 'but the difference is physically small (apogee within 0.5%)', a.summary.maxAltitude, b.summary.maxAltitude, { rel: 5e-3 });
  assertNoFailures(rec, s0);
});

test('C6c: TURBULENT wind (as stored, sigma=0.2 m/s) with fixed randomSeed must be reproducible (PROTOCOL.md: "fix randomSeed for reproducible results")', async () => {
  const s0 = rec.rows.length;
  // same doc, same options, rerun: same wind realisation
  const same = await freshRun(FILE, 3, { randomSeed: 4242 }, 2);
  const once = await freshRun(FILE, 3, { randomSeed: 4242 }, 1);
  rec.info('C6 determinism', 'turbulent, same doc', 'rerun vs single run (different docs) apogee', `${same.summary.maxAltitude} vs ${once.summary.maxAltitude}`);
  // fresh loads, same seed
  const a = await freshRun(FILE, 3, { randomSeed: 4242 }), b = await freshRun(FILE, 3, { randomSeed: 4242 });
  rec.flag('C6 determinism', 'A simple model rocket sim3 TURBULENT seed 4242', 'two fresh loads with the same randomSeed give identical results', identical(a, b),
    `apogee ${a.summary.maxAltitude} vs ${b.summary.maxAltitude}; time ${a.summary.flightTime} vs ${b.summary.flightTime}`,
    'BUG #4 (docs/PROTOCOL.md promises reproducibility): the pink-noise wind seed is a final field fixed when SimulationOptions is constructed (random at every load) and is NOT driven by randomSeed; randomSeed only seeds the pitch/yaw jitter in RK4SimulationStepper.');
  // different seeds, turbulent: results differ (trivially, wind is random anyway)
  // proof that the wind is what varies: turbulence off removes the variation entirely
  const c = await freshRun(FILE, 3, { randomSeed: 4242, windTurbulenceIntensity: 0 }), d = await freshRun(FILE, 3, { randomSeed: 4242, windTurbulenceIntensity: 0 });
  rec.flag('C6 determinism', 'A simple model rocket sim3 turbulence=0 seed 4242', 'removing turbulence makes it reproducible (=> turbulence seed is the only unseeded randomness)', identical(c, d), '');
  // wind has an effect: wind>0 drifts, wind=0 does not
  const calm = await freshRun(FILE, 3, { ...CALM, randomSeed: 5 });
  const windy = await freshRun(FILE, 3, { windSpeedAverage: 5, windTurbulenceIntensity: 0, randomSeed: 5 });
  const drift = (r) => Math.max(...r.branches[0].data.lateral_distance);
  rec.flag('C6 wind', 'A simple model rocket sim3', 'wind 5 m/s drifts the rocket more than zero wind', drift(windy) > drift(calm) + 1, `max lateral distance: calm ${drift(calm).toFixed(2)} m, 5 m/s ${drift(windy).toFixed(2)} m`);
  assertNoFailures(rec, s0);
});

test('C6d: unseeded turbulent runs really vary between loads (sanity: not a constant)', async () => {
  const s0 = rec.rows.length;
  const vals = [];
  for (let i = 0; i < 4; i++) vals.push((await freshRun(FILE, 3, undefined)).summary.maxAltitude);
  rec.flag('C6 wind', 'A simple model rocket sim3 turbulent unseeded x4', 'at least 2 distinct apogees across 4 loads', new Set(vals).size >= 2, vals.map((v) => v.toFixed(3)).join(', '));
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C7 round trip
const RT_FILES = ['A simple model rocket.ork', 'Two stage high power rocket.ork', 'Clustered motors.ork', 'Pods--airframes and winglets.ork', 'Parallel booster staging.ork', 'Tube fin rocket.ork', 'Simulation extensions.ork'];
for (const f of RT_FILES) {
  test(`C7: doc.save -> doc.open round trip: ${f}`, async () => {
    const s0 = rec.rows.length;
    const p = examplePath(f);
    const opts = { ...CALM, randomSeed: 99 };
    // original: static numbers first (before any tree read), then a calm run, then tree
    const docA = (await engine.call('doc.open', { path: p })).docId;
    const cfgs = (await engine.call('config.list', { docId: docA })).configs;
    const stA = [];
    for (const c of cfgs) stA.push(await engine.call('stability.compute', { docId: docA, configId: c.id }));
    const listA = (await engine.call('sim.list', { docId: docA })).simulations;
    const runsA = [];
    for (const s of listA) { await engine.call('sim.setOptions', { docId: docA, simId: s.id, options: opts }); runsA.push(await engine.call('sim.run', { docId: docA, simId: s.id, maxPoints: 1000000 })); }
    // save BEFORE any tree read: rocket.get corrupts the design and the corruption is written into the file (bug #1: <stage number> shifted, <separationconfiguration> lost)
    const tmp = B.tmpOrk('rt');
    await engine.call('doc.save', { docId: docA, path: tmp });
    const treeA = (await engine.call('rocket.get', { docId: docA })).tree;
    const dB = await engine.call('doc.open', { path: tmp });
    const docB = dB.docId;
    rec.eq('C7', f, 'simulation count preserved', listA.length, dB.simulationCount);
    // stored data after reload (as saved by OpenRocket: limited decimals) vs run results
    const listB = (await engine.call('sim.list', { docId: docB })).simulations;
    for (let i = 0; i < listA.length; i++) {
      rec.eq('C7', `${f} sim${i}`, 'name/configId preserved', [listA[i].name, listA[i].configId], [listB[i].name, listB[i].configId]);
      if (listB[i].summary) for (const k of ['maxAltitude', 'maxVelocity', 'flightTime']) rec.num('C7 stored', `${f} sim${i}`, `${k} after save/open (stored data) vs run`, runsA[i].summary[k], listB[i].summary[k], { rel: 2e-3, abs: 1e-3, why: 'file stores 3-4 significant decimals' });
    }
    // static numbers identical (config ids preserved)
    const cfgB = (await engine.call('config.list', { docId: docB })).configs;
    rec.eq('C7', f, 'flight configuration ids + motors preserved', cfgs.map((c) => [c.id, c.motors.map((m) => m.motor + '/' + m.delay)]), cfgB.map((c) => [c.id, c.motors.map((m) => m.motor + '/' + m.delay)]));
    for (let i = 0; i < cfgs.length; i++) {
      const sB = await engine.call('stability.compute', { docId: docB, configId: cfgB[i].id });
      for (const k of ['cpX', 'cnAlpha', 'launchCgX', 'burnoutCgX', 'launchMass', 'burnoutMass', 'marginCalibers']) rec.num('C7 static', `${f} cfg${i}`, k, stA[i][k], sB[k], { rel: 1e-9, abs: 1e-12 });
    }
    // re-simulation after reload equals original run (same seed, calm) -- compare identical series
    for (let i = 0; i < listB.length; i++) {
      await engine.call('sim.setOptions', { docId: docB, simId: listB[i].id, options: opts });
      const rB = await engine.call('sim.run', { docId: docB, simId: listB[i].id, maxPoints: 1000000 });
      const a = runsA[i], b = rB;
      let worst = 0;
      for (const k of Object.keys(a.summary)) worst = Math.max(worst, Math.abs(a.summary[k] - b.summary[k]) / Math.max(1e-12, Math.abs(a.summary[k]) || 1));
      rec.num('C7 re-sim', `${f} sim${i}`, 'summary after save/open re-run vs original run (max rel)', 0, worst, { abs: 1e-9, why: 'identical inputs; only text round-trip of doubles in the .ork file' });
      const nbr = rB.branches.length === a.branches.length;
      rec.eq('C7 re-sim', `${f} sim${i}`, 'branch count', a.branches.length, b.branches.length);
      if (nbr) rec.eq('C7 re-sim', `${f} sim${i}`, 'event type sequence', a.branches.map((x) => x.events.map((e) => e.type)), b.branches.map((x) => x.events.map((e) => e.type)));
      if (nbr) { const ta = a.branches[0].data.altitude, tb = b.branches[0].data.altitude; let m = 0; if (ta.length === tb.length) for (let q = 0; q < ta.length; q++) m = Math.max(m, Math.abs(ta[q] - tb[q])); else m = Infinity; rec.num('C7 re-sim', `${f} sim${i}`, 'altitude series max abs diff [m]', 0, m, { abs: 1e-6 }); }
    }
    // tree equality (all properties except bug-#1-corrupted ones)
    const treeB = (await engine.call('rocket.get', { docId: docB })).tree;
    const d = diff(snapshot(treeA), snapshot(treeB), 1e-9);
    rec.flag('C7 tree', f, `tree/properties identical after save+open (${snapshot(treeA).size} components)`, d.length === 0, d.slice(0, 5).map((x) => `${x.name}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
    assertNoFailures(rec, s0);
  });
}

test('C7b: programmatic rocket: save -> open -> save -> open is a fixed point (tree + stability + simulation)', async () => {
  const s0 = rec.rows.length;
  const b = await B.buildRocket(engine, { motor: 'C6', motorOpts: { manufacturer: 'Estes' }, bodyLen: 0.4, parachute: true, delay: 5 });
  const live = (await engine.call('rocket.get', { docId: b.docId })).tree;
  const L1 = await B.launder(engine, b.docId, 'rt1');
  const st1 = await engine.call('stability.compute', { docId: L1.docId, configId: b.configId });
  const sim1 = await B.addSim(engine, L1.docId, { ...CALM, randomSeed: 3 });
  const r1 = await engine.call('sim.run', { docId: L1.docId, simId: sim1, maxPoints: 1000000 });
  const t1 = (await engine.call('rocket.get', { docId: L1.docId })).tree;
  const L2 = await B.launder(engine, L1.docId, 'rt2');
  const st2 = await engine.call('stability.compute', { docId: L2.docId, configId: b.configId });
  const list2 = await engine.call('sim.list', { docId: L2.docId });
  rec.eq('C7b', 'built rocket', 'simulation survives save/open', 1, list2.simulations.length);
  await engine.call('sim.setOptions', { docId: L2.docId, simId: list2.simulations[0].id, options: { ...CALM, randomSeed: 3 } });
  const r2 = await engine.call('sim.run', { docId: L2.docId, simId: list2.simulations[0].id, maxPoints: 1000000 });
  const t2 = (await engine.call('rocket.get', { docId: L2.docId })).tree;
  for (const k of ['cpX', 'launchCgX', 'launchMass', 'burnoutMass', 'marginCalibers']) rec.num('C7b', 'built rocket', 'stability ' + k, st1[k], st2[k], { rel: 1e-12 });
  rec.flag('C7b', 'built rocket', 'simulation results identical after second round trip', identical(r1, r2), `${r1.summary.maxAltitude} vs ${r2.summary.maxAltitude}`);
  const dd = diff(snapshot(live), snapshot(t1), 1e-9);
  rec.flag('C7b', 'built rocket', 'tree after 1st round trip == tree as built (all properties)', dd.length === 0, dd.slice(0, 6).map((x) => `${x.type}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
  const d2 = diff(snapshot(t1), snapshot(t2), 1e-9);
  rec.flag('C7b', 'built rocket', 'tree after 2nd round trip == after 1st (fixed point)', d2.length === 0, d2.slice(0, 6).map((x) => `${x.type}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
  assertNoFailures(rec, s0);
});
