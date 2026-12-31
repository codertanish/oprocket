'use strict';
// LAYER E - regression tests for the engine fixes announced after the first verification run (bugs 1-8 of the first report).
// Every test here FAILED against the previous engine jar (or asserts behaviour that did not exist), so it pins the fix.
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const { EngineClient } = require('@oprocket/engine-client');
const { Recorder, assertNoFailures, startEngine, loadRef, examplePath, keyOf, CACHE } = require('../lib/common');
const { readOrkXml } = require('../lib/zip');
const B = require('../lib/build');
const { snapshot, diff } = require('../lib/snap');
const path = require('node:path');

const rec = new Recorder('E', 'engine-fixes');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

const CALM = { windTurbulenceIntensity: 0, randomSeed: 12345 };
const BIG = 1000000000;
const rel = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));
const stageNumbers = (xml) => [...xml.matchAll(/<stage number="(-?\d+)"/g)].map((m) => m[1]);
const sepConfigs = (xml) => (xml.match(/<separationconfiguration/g) || []).length;
const pick = (xml) => stageNumbers(xml.replace(/<stage number="0" active="true"\/>/g, '')); // header stubs carry no structure

// ---------------------------------------------------------------------------------------------------------------------
// E1 (was bug 1): reads must not change stage numbers -> staging survives reads, and a saved file keeps its stage structure
for (const file of ['Two stage high power rocket.ork', 'Three stage low power rocket.ork', 'Parallel booster staging.ork', 'Pods--powered with recovery deployment.ork']) {
  test(`E1: five rocket.get/component.get calls do not change the flight or the saved file: ${file}`, async () => {
    const s0 = rec.rows.length;
    const ref = loadRef(file);
    const p = examplePath(file);
    const d = await engine.call('doc.open', { path: p });
    let tree;
    for (let i = 0; i < 5; i++) tree = (await engine.call('rocket.get', { docId: d.docId })).tree;
    for (const n of [tree, ...tree.children]) await engine.call('component.get', { docId: d.docId, id: n.id });
    const stage = tree.children.length ? tree.children[0] : tree;
    const sims = await engine.call('sim.list', { docId: d.docId });
    const idx = ref.simulations.findIndex((s) => s.calm && s.calm.ok);
    await engine.call('sim.setOptions', { docId: d.docId, simId: sims.simulations[idx].id, options: CALM });
    const run = await engine.call('sim.run', { docId: d.docId, simId: sims.simulations[idx].id, maxPoints: 10 });
    const rc = ref.simulations[idx].calm.flight;
    rec.num('E1 flight after 5+ reads', file + ` sim${idx}`, 'maxAltitude == reference (untouched document)', rc.summary.maxAltitude, run.summary.maxAltitude, { rel: 1e-9, abs: 1e-12 }, 'before the fix: 554.5 m instead of 675 m for the two stage rocket');
    rec.num('E1 flight after 5+ reads', file + ` sim${idx}`, 'flightTime == reference', rc.summary.flightTime, run.summary.flightTime, { rel: 1e-9, abs: 1e-12 });
    rec.eq('E1 flight after 5+ reads', file + ` sim${idx}`, 'flight branches (staging) == reference', rc.branchCount, run.branches.length);
    if (/^Two stage/.test(file)) rec.flag('E1 flight after 5+ reads', file, 'two stage example: apogee ~675 m and 2 branches (sim 0, calm)', Math.abs(run.summary.maxAltitude - 675) < 25 && run.branches.length === 2, `apogee ${run.summary.maxAltitude} m, ${run.branches.length} branches`, 'the brief quotes ~675 m (stored, turbulent); calm re-run is within 25 m');
    // stage properties are stable
    const props = (n, k) => (n.properties.find((q) => q.name === k) || {}).value;
    const t1 = (await engine.call('rocket.get', { docId: d.docId })).tree;
    const st = (t) => { const o = []; (function w(n) { if (n.type === 'AxialStage' || n.type === 'ParallelStage' || n.type === 'PodSet') o.push([n.id, props(n, 'stageNumber'), props(n, 'stageActive'), props(n, 'relativeToStage')]); n.children.forEach(w); })(t); return JSON.stringify(o); };
    rec.eq('E1 stage properties', file, 'stage numbers / active flags unchanged between two further reads (no --stageNumber side effect)', st(t1), st((await engine.call('rocket.get', { docId: d.docId })).tree));
    // doc.save after the reads: same stage structure as the example file
    const out = B.tmpOrk('e1');
    await engine.call('doc.save', { docId: d.docId, path: out });
    const a = readOrkXml(p), b = readOrkXml(out);
    rec.eq('E1 saved file', file, '<stage number=...> sequence equals the original file', stageNumbers(a), stageNumbers(b));
    rec.eq('E1 saved file', file, '<separationconfiguration> block count equals the original', sepConfigs(a), sepConfigs(b));
    // re-open and re-simulate: identical to the reference of the ORIGINAL file
    const d2 = await engine.call('doc.open', { path: out });
    const sims2 = await engine.call('sim.list', { docId: d2.docId });
    await engine.call('sim.setOptions', { docId: d2.docId, simId: sims2.simulations[idx].id, options: CALM });
    const run2 = await engine.call('sim.run', { docId: d2.docId, simId: sims2.simulations[idx].id, maxPoints: 10 });
    rec.num('E1 saved file', file + ` sim${idx}`, 'maxAltitude after save+open == reference', rc.summary.maxAltitude, run2.summary.maxAltitude, { rel: 1e-9, abs: 1e-12 }, 'round trip keeps staging');
    rec.eq('E1 saved file', file + ` sim${idx}`, 'branches after save+open', rc.branchCount, run2.branches.length);
    await engine.call('doc.close', { docId: d.docId }); await engine.call('doc.close', { docId: d2.docId });
    assertNoFailures(rec, s0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// E2 (was bug 2): the wire never carries NaN / Infinity tokens; plugged motors report null + plugged:true
test('E2: motors.search sweeps never emit unparsable JSON; plugged delays are null', async () => {
  const s0 = rec.rows.length;
  const e = await startEngine();
  try {
    let motors = 0, nulls = 0, nums = 0, bad = 0;
    const queries = ['C6', 'A8', 'B6', 'D12', 'E9', 'F52', 'G77', 'H128', 'I211', 'J350', 'K550', 'Estes', 'AeroTech', ''];
    for (const q of queries) {
      const r = await e.call('motors.search', { query: q, limit: 500 });
      for (const set of r.results) for (const m of set.motors) {
        motors++;
        for (const dl of m.delays || []) { if (dl === null) nulls++; else if (typeof dl === 'number' && Number.isFinite(dl)) nums++; else bad++; }
      }
    }
    for (const filt of [{ impulseClass: 'C' }, { impulseClass: 'A' }, { manufacturer: 'Estes' }, { diameterMm: 18 }]) await e.call('motors.search', { ...filt, limit: 500 });
    rec.flag('E2 wire', 'motors.search x 14 queries + 4 filters', 'no raw stdout line that fails JSON.parse (was: bare Infinity, call hung forever)', e.badLines.length === 0, `${motors} motors, ${e.badLines.length} bad lines ${e.badLines.slice(0, 2).join(' | ')}`);
    rec.flag('E2 wire', 'motors.search', 'every delay is a finite number or null (never Infinity/NaN/string)', bad === 0, `${nums} numeric delays, ${nulls} null (plugged), ${bad} other`);
    rec.flag('E2 wire', 'motors.search', 'plugged motors exist in the sweep and are reported as null', nulls > 0, String(nulls));
    // first call on a brand-new client must be answerable (engine.info first)
    const c = new EngineClient(); await c.start();
    const info = await Promise.race([c.call('engine.info'), new Promise((_, rj) => setTimeout(() => rj(new Error('engine.info timed out')), 60000))]);
    rec.flag('E2 wire', 'fresh EngineClient', 'call("engine.info") as the very first call resolves', !!info && /24\.12/.test(JSON.stringify(info)), JSON.stringify(info).slice(0, 120));
    await c.stop();
  } finally { await e.stop(); }
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E3 (was bug 6): NaN is null, never 0
test('E3: values OpenRocket reports as NaN are JSON null in series and summaries (engine == reference NaN positions exactly)', async () => {
  const s0 = rec.rows.length;
  for (const file of ['A simple model rocket.ork', 'Dual parachute deployment.ork', 'Two stage high power rocket.ork']) {
    const ref = loadRef(file);
    const d = await engine.call('doc.open', { path: examplePath(file) });
    const sims = await engine.call('sim.list', { docId: d.docId });
    const idx = ref.simulations.findIndex((s) => s.calm && s.calm.ok);
    await engine.call('sim.setOptions', { docId: d.docId, simId: sims.simulations[idx].id, options: CALM });
    const run = await engine.call('sim.run', { docId: d.docId, simId: sims.simulations[idx].id, maxPoints: BIG });
    const rb = ref.simulations[idx].calm.flight.branches[0], eb = run.branches[0];
    let refNaN = 0, engNull = 0, zeroForNaN = 0, nullForNum = 0;
    for (const t of rb.types) {
      const k = keyOf(t.name); if (k === 'computation_time') continue;
      const r = rb.data[t.name], en = eb.data[k];
      for (let i = 0; i < r.length; i++) { if (r[i] === null) { refNaN++; if (en[i] === null) engNull++; else if (en[i] === 0) zeroForNaN++; } else if (en[i] === null) nullForNum++; }
    }
    rec.eq('E3 series', file + ` sim${idx}`, 'NaN samples in reference == null samples in engine (count)', refNaN, engNull);
    rec.eq('E3 series', file + ` sim${idx}`, 'NaN reported as 0 (the old behaviour) -> must be 0 samples', 0, zeroForNaN);
    rec.eq('E3 series', file + ` sim${idx}`, 'null where the reference has a number -> must be 0 samples', 0, nullForNum);
    rec.flag('E3 series', file, 'the sweep actually contains NaN samples (stability on the rod)', refNaN > 0, String(refNaN));
    const m = eb.data.stability_margin_calibers;
    rec.flag('E3 series', file, 'stability_margin_calibers[0] is null on the rod (not 0)', m[0] === null, String(m[0]));
    for (const k of Object.keys(ref.simulations[idx].calm.flight.summary)) {
      const rv = ref.simulations[idx].calm.flight.summary[k];
      if (rv === null) rec.flag('E3 summary', file, `${k}: reference NaN -> engine null`, run.summary[k] === null, String(run.summary[k]));
    }
    await engine.call('doc.close', { docId: d.docId });
  }
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E4 (was bug 5): atomic and idempotent edits, with exact error codes
test('E4: component.add / setProperties / sim.setOptions are all-or-nothing; equal values are skipped', async () => {
  const s0 = rec.rows.length;
  const b = await B.buildRocket(engine, { motor: 'C6', motorOpts: { manufacturer: 'Estes' } });
  const docId = b.docId;
  const count = async () => B.flatten((await engine.call('rocket.get', { docId })).tree).length;
  const err = async (m, p) => { try { await engine.call(m, { docId, ...p }); return null; } catch (e) { return e; } };
  const n0 = await count();
  let e = await err('component.add', { type: 'MassComponent', parentId: b.body, properties: { componentMass: 0.01, noSuchProperty: 1 } });
  rec.flag('E4 atomic add', 'unknown property', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  rec.eq('E4 atomic add', 'unknown property', 'component count unchanged (was +1 half-created component)', n0, await count());
  e = await err('component.add', { type: 'MassComponent', parentId: b.body, properties: { componentMass: 0.01, axialMethod: 'NOT_A_METHOD' } });
  rec.flag('E4 atomic add', 'invalid enum value', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  rec.eq('E4 atomic add', 'invalid enum value', 'component count unchanged', n0, await count());
  e = await err('component.add', { type: 'MassComponent', parentId: b.body, properties: { sectionMass: 1 } });
  rec.flag('E4 atomic add', 'read-only property', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  rec.eq('E4 atomic add', 'read-only property', 'component count unchanged', n0, await count());
  const before = snapshot((await engine.call('rocket.get', { docId })).tree);
  e = await err('component.setProperties', { id: b.body, properties: { length: 0.123, noSuchProperty: 1 } });
  rec.flag('E4 atomic set', 'valid + unknown', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  e = await err('component.setProperties', { id: b.body, properties: { length: 0.123, material: 'No such material' } });
  rec.flag('E4 atomic set', 'valid + bad material', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  e = await err('component.setProperties', { id: b.body, properties: { length: 0.123, mass: 5 } });
  rec.flag('E4 atomic set', 'valid + read-only', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  const after = snapshot((await engine.call('rocket.get', { docId })).tree);
  const dd = diff(before, after).filter((x) => x.kind === 'structure' || !x.readOnly);
  rec.flag('E4 atomic set', 'three rejected requests', 'design completely unchanged (was: length 0.3 -> 0.123 stuck)', dd.length === 0, dd.slice(0, 4).map((x) => `${x.name}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
  // sim options
  const simId = await B.addSim(engine, docId, { windSpeedAverage: 1, randomSeed: 5 });
  const o0 = (await engine.call('sim.getOptions', { docId, simId })).options;
  e = await err('sim.setOptions', { simId, options: { launchRodLength: 2.5, noSuchOption: 1 } });
  rec.flag('E4 atomic options', 'valid + unknown', 'rejected with -32602', !!e && e.code === -32602, e ? e.code + ' ' + e.message : 'accepted');
  const o1 = (await engine.call('sim.getOptions', { docId, simId })).options;
  rec.eq('E4 atomic options', 'valid + unknown', 'options unchanged (launchRodLength not applied)', o0, o1);
  // idempotence: writing every current value back changes nothing, including *Automatic flags
  const cur = (await engine.call('component.get', { docId, id: b.body })).properties.filter((p) => !p.readOnly && p.value !== null);
  const props = Object.fromEntries(cur.map((p) => [p.name, p.value]));
  const b4 = snapshot((await engine.call('rocket.get', { docId })).tree);
  await engine.call('component.setProperties', { docId, id: b.body, properties: props });
  const a4 = snapshot((await engine.call('rocket.get', { docId })).tree);
  const d4 = diff(b4, a4);
  rec.flag('E4 idempotent', 'BodyTube (automatic outer radius)', `writing all ${cur.length} current values changes nothing (incl. outerRadiusAutomatic / filled)`, d4.length === 0, d4.slice(0, 4).map((x) => `${x.prop}: ${x.before} -> ${x.after}`).join('; '));
  // an explicit pin still works
  await engine.call('component.setProperties', { docId, id: b.body, properties: { outerRadiusAutomatic: false } });
  const pinned = (await engine.call('component.get', { docId, id: b.body })).properties.find((p) => p.name === 'outerRadiusAutomatic').value;
  rec.eq('E4 idempotent', 'BodyTube', 'explicit outerRadiusAutomatic:false is honoured', false, pinned);
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E5 (was bug 4): randomSeed reproduces turbulent flights, checked against an independent oracle (ref.SeededRunner)
const SEEDED = ['A simple model rocket', 'Two stage high power rocket', 'Dual parachute deployment', 'Clustered motors'];
for (const name of SEEDED) {
  test(`E5: turbulent flight with the stored wind and a fixed randomSeed is reproducible and equals the oracle: ${name}`, async () => {
    const s0 = rec.rows.length;
    const orc = JSON.parse(fs.readFileSync(path.join(CACHE, 'ref-seeded', name + '.json'), 'utf8'));
    const file = name + '.ork';
    const runSeed = async (seed) => {
      const d = await engine.call('doc.open', { path: examplePath(file) });
      const sims = await engine.call('sim.list', { docId: d.docId });
      const r = await engine.call('sim.run', { docId: d.docId, simId: sims.simulations[0].id, maxPoints: BIG, options: { randomSeed: seed } });
      await engine.call('doc.close', { docId: d.docId });
      return r;
    };
    const o = await (async () => { const d = await engine.call('doc.open', { path: examplePath(file) }); const s = await engine.call('sim.list', { docId: d.docId }); const r = (await engine.call('sim.getOptions', { docId: d.docId, simId: s.simulations[0].id })).options; await engine.call('doc.close', { docId: d.docId }); return r; })();
    rec.flag('E5 seeds', name, 'the stored wind really is turbulent (sigma > 0)', o.windSpeedDeviation > 0 || o.windTurbulenceIntensity > 0, `sigma=${o.windSpeedDeviation} intensity=${o.windTurbulenceIntensity}`);
    const a1 = await runSeed(4242), a2 = await runSeed(4242), c = await runSeed(4243);
    const cmp = (refF, eng, label, item) => {
      rec.num('E5 vs oracle', item, `${label}: maxAltitude`, refF.summary.maxAltitude, eng.summary.maxAltitude, { rel: 1e-9, abs: 1e-12 }, 'oracle = PinkNoiseWindModel(seed) swapped in by ref.SeededRunner (independent code)');
      rec.num('E5 vs oracle', item, `${label}: maxVelocity`, refF.summary.maxVelocity, eng.summary.maxVelocity, { rel: 1e-9, abs: 1e-12 });
      rec.num('E5 vs oracle', item, `${label}: flightTime`, refF.summary.flightTime, eng.summary.flightTime, { rel: 1e-9, abs: 1e-12 });
      rec.eq('E5 vs oracle', item, `${label}: branch count`, refF.branchCount, eng.branches.length);
      let worst = 0, n = 0;
      refF.branches.forEach((rb, bi) => { for (const t of rb.types) { const k = keyOf(t.name); if (k === 'computation_time') continue; const r = rb.data[t.name], en = eng.branches[bi].data[k]; for (let i = 0; i < r.length; i++) { n++; if (r[i] === null || en[i] === null) { if (r[i] !== en[i]) worst = Infinity; } else worst = Math.max(worst, rel(r[i], en[i])); } } });
      rec.num('E5 vs oracle', item, `${label}: max relative error over every series sample (${n})`, 0, worst, { abs: 1e-9 });
    };
    cmp(orc.seed4242.flight, a1, 'seed 4242', name);
    cmp(orc.seed4243.flight, c, 'seed 4243', name);
    rec.eq('E5 repeatability', name, 'engine: same seed twice -> identical maxAltitude (bit-for-bit)', a1.summary.maxAltitude, a2.summary.maxAltitude);
    rec.eq('E5 repeatability', name, 'engine: same seed twice -> identical altitude series', a1.branches[0].data.altitude, a2.branches[0].data.altitude);
    rec.eq('E5 repeatability', name, 'oracle: same seed twice -> identical maxAltitude (oracle is deterministic)', orc.seed4242.flight.summary.maxAltitude, orc.seed4242_again.flight.summary.maxAltitude);
    rec.flag('E5 seeds differ', name, 'seed 4243 gives a different flight than 4242 (turbulence really depends on the seed)', a1.summary.maxAltitude !== c.summary.maxAltitude, `${a1.summary.maxAltitude} vs ${c.summary.maxAltitude}`);
    assertNoFailures(rec, s0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// E6: plugged motor assigned and simulated; E6b: a new rocket has a real configuration and motors.assign refreshes it
test('E6: plugged motor (no ejection charge) can be assigned, listed and simulated', async () => {
  const s0 = rec.rows.length;
  const { motor } = await B.findMotor(engine, 'C6', { manufacturer: 'Estes' });
  const mk = async (delay) => { const b = await B.buildRocket(engine, { motor: 'C6', motorOpts: { manufacturer: 'Estes' }, delay, parachuteProps: {} }); return b; };
  const b = await mk(null);
  const cl = await engine.call('config.list', { docId: b.docId });
  const cfg = cl.configs.find((c) => c.hasMotors);
  const mm = cfg.motors[0];
  rec.flag('E6 plugged', 'config.list', 'motor entry has delay null and plugged true', mm.delay === null && mm.plugged === true, JSON.stringify(mm));
  const simId = await B.addSim(engine, b.docId, { ...CALM, windSpeedAverage: 0, windSpeedDeviation: 0, launchRodAngle: 0 });
  const run = await engine.call('sim.run', { docId: b.docId, simId, maxPoints: BIG });
  const types = run.branches[0].events.map((x) => x.type);
  rec.flag('E6 plugged', 'sim.run', 'simulation runs to completion with a finite apogee', Number.isFinite(run.summary.maxAltitude) && run.summary.maxAltitude > 10, String(run.summary.maxAltitude));
  rec.flag('E6 plugged', 'events', 'no EJECTION_CHARGE event (plugged)', !types.includes('EJECTION_CHARGE'), types.join(','));
  rec.flag('E6 plugged', 'events', 'burnout happens and the rocket reaches the ground (GROUND_HIT or END)', types.includes('BURNOUT') && types.includes('GROUND_HIT'), types.join(','));
  // reference rocket with a real delay long enough to eject after apogee: identical until ejection => same maxAltitude
  const b2 = await mk(7);
  const sim2 = await B.addSim(engine, b2.docId, { ...CALM, windSpeedAverage: 0, windSpeedDeviation: 0, launchRodAngle: 0 });
  const run2 = await engine.call('sim.run', { docId: b2.docId, simId: sim2, maxPoints: BIG });
  const ej = run2.branches[0].events.find((x) => x.type === 'EJECTION_CHARGE');
  const apo = run2.branches[0].events.find((x) => x.type === 'APOGEE');
  rec.flag('E6 plugged', 'control rocket (delay 7 s)', 'has an ejection charge event', !!ej, String(ej && ej.time));
  if (ej && apo && ej.time > apo.time + 0.5) rec.num('E6 plugged', 'plugged vs delay 7 s (ejection after apogee)', 'maxAltitude identical (flights coincide until ejection)', run2.summary.maxAltitude, run.summary.maxAltitude, { rel: 1e-6 }, 'unrelated to the ejection charge, only the descent differs');
  else rec.info('E6 plugged', 'control rocket', 'ejection (' + (ej && ej.time) + ' s) not after apogee (' + (apo && apo.time) + ' s): maxAltitude comparison skipped', '');
  // the plugged motor never ejects => ballistic fall, harder landing than with the parachute
  rec.flag('E6 plugged', 'descent', 'ballistic descent lands faster than the control with parachute', run.summary.groundHitVelocity > run2.summary.groundHitVelocity, `${run.summary.groundHitVelocity} vs ${run2.summary.groundHitVelocity} m/s`);
  assertNoFailures(rec, s0);
});

test('E6b: a new rocket has a real flight configuration; motors.assign / clear without configId refresh config.list and the summary', async () => {
  const s0 = rec.rows.length;
  const d = await engine.call('doc.new');
  const cl = await engine.call('config.list', { docId: d.docId });
  rec.flag('E6b new rocket', 'config.list', 'exactly one configuration and it is selected', cl.configs.length === 1 && cl.configs[0].selected === true, JSON.stringify(cl.configs.map((c) => [c.name, c.selected])));
  const b = await B.buildRocket(engine, { motor: null });
  const { motor } = await B.findMotor(engine, 'C6', { manufacturer: 'Estes' });
  const mount = (await engine.call('component.add', { docId: b.docId, type: 'InnerTube', parentId: b.body, properties: { outerRadius: motor.diameter / 2 + 0.0005, thickness: 0.0005, length: motor.length + 0.01, axialMethod: 'BOTTOM', axialOffset: 0 } })).id;
  const s1 = (await engine.call('rocket.get', { docId: b.docId })).summary;
  const asg = await engine.call('motors.assign', { docId: b.docId, mountId: mount, digest: motor.digest, delay: 5 });
  const l2 = await engine.call('config.list', { docId: b.docId });
  const hasM = l2.configs.filter((c) => c.hasMotors);
  rec.flag('E6b assign', 'config.list after assign (no configId)', 'a configuration now lists the motor', hasM.length >= 1 && hasM[0].motors[0].motor === 'C6', JSON.stringify(l2.configs.map((c) => [c.name, c.hasMotors])));
  rec.flag('E6b assign', 'returned summary', 'hasMotors true and launchMass increased by the motor launch mass', asg.summary.hasMotors === true && Math.abs(asg.summary.launchMass - s1.launchMass - motor.launchMass) < 1e-9, `${s1.launchMass} -> ${asg.summary.launchMass} (+${motor.launchMass})`);
  const sim = await B.addSim(engine, b.docId, { ...CALM, windSpeedAverage: 0, windSpeedDeviation: 0, launchRodAngle: 0 });
  const run = await engine.call('sim.run', { docId: b.docId, simId: sim, maxPoints: 10 });
  rec.flag('E6b assign', 'sim.run', 'a simulation on that configuration flies (apogee > 10 m) and has a BURNOUT', run.summary.maxAltitude > 10 && run.branches[0].events.some((x) => x.type === 'BURNOUT'), String(run.summary.maxAltitude));
  const cleared = await engine.call('motors.clear', { docId: b.docId, mountId: mount });
  const l3 = await engine.call('config.list', { docId: b.docId });
  rec.flag('E6b clear', 'motors.clear without configId', 'summary hasMotors false and launchMass back to the motorless value', cleared.summary.hasMotors === false && Math.abs(cleared.summary.launchMass - s1.launchMass) < 1e-9, `${cleared.summary.launchMass} vs ${s1.launchMass}`);
  rec.flag('E6b clear', 'config.list after clear', 'no configuration lists a motor', l3.configs.every((c) => !c.hasMotors), JSON.stringify(l3.configs.map((c) => [c.name, c.hasMotors])));
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E7: recovery deployment edits change the flight as physics demands
async function chuteRocket(chuteProps) {
  const b = await B.buildRocket(engine, { motor: 'F52', motorOpts: { manufacturer: 'AeroTech' }, delay: null, bodyLen: 0.5, parachuteProps: chuteProps });
  return b;
}
const flyCalm = async (b) => {
  const simId = await B.addSim(engine, b.docId, { ...CALM, windSpeedAverage: 0, windSpeedDeviation: 0, launchRodAngle: 0, timeStep: 0.02 });
  return engine.call('sim.run', { docId: b.docId, simId, maxPoints: BIG });
};
const altAt = (br, t) => { const T = br.data.time, A = br.data.altitude; let i = T.findIndex((x) => x >= t); if (i <= 0) return A[0]; const f = (t - T[i - 1]) / (T[i] - T[i - 1]); return A[i - 1] + f * (A[i] - A[i - 1]); };
test('E7: recovery deployEvent / deployAltitude / deployDelay edits change the simulated flight', async () => {
  const s0 = rec.rows.length;
  const b = await chuteRocket({});
  const set = (p) => engine.call('component.setProperties', { docId: b.docId, id: b.parachute, properties: p });
  const get = async () => Object.fromEntries((await engine.call('component.get', { docId: b.docId, id: b.parachute })).properties.map((q) => [q.name, q.value]));
  await set({ deployEvent: 'ALTITUDE', deployAltitude: 300, deployDelay: 0 });
  let g = await get();
  rec.flag('E7 deploy', 'read back', 'deployEvent=ALTITUDE, deployAltitude=300, deployDelay=0', g.deployEvent === 'ALTITUDE' && g.deployAltitude === 300 && g.deployDelay === 0, JSON.stringify([g.deployEvent, g.deployAltitude, g.deployDelay]));
  const r300 = await flyCalm(b);
  const dep = (r) => r.branches[0].events.find((x) => /RECOVERY_DEVICE_DEPLOYMENT/.test(x.type));
  const ev300 = dep(r300);
  rec.flag('E7 deploy', 'ALTITUDE 300 m', 'a recovery deployment event exists', !!ev300, r300.branches[0].events.map((x) => x.type).join(','));
  if (ev300) rec.num('E7 deploy', 'ALTITUDE 300 m', 'altitude at the deployment event (m, interpolated from series)', 300, altAt(r300.branches[0], ev300.time), { abs: 3 }, 'one 0.02 s step at ~ -25 m/s is 0.5 m; allow 3 m');
  rec.flag('E7 deploy', 'ALTITUDE 300 m', 'apogee exceeds 300 m so the rocket descends through the trigger altitude', r300.summary.maxAltitude > 350, String(r300.summary.maxAltitude));
  await set({ deployAltitude: 100 });
  const r100 = await flyCalm(b);
  const ev100 = dep(r100);
  if (ev100) rec.num('E7 deploy', 'ALTITUDE 100 m', 'altitude at the deployment event (m)', 100, altAt(r100.branches[0], ev100.time), { abs: 3 });
  rec.flag('E7 deploy', 'ALTITUDE 300 vs 100 m', 'maxAltitude unchanged (the chute is only opened on the way down)', rel(r300.summary.maxAltitude, r100.summary.maxAltitude) < 1e-9, `${r300.summary.maxAltitude} vs ${r100.summary.maxAltitude}`);
  rec.flag('E7 deploy', 'ALTITUDE 300 vs 100 m', 'deployment event time later for the lower trigger altitude', !!ev100 && !!ev300 && ev100.time > ev300.time, `${ev300 && ev300.time} vs ${ev100 && ev100.time}`);
  rec.flag('E7 deploy', 'ALTITUDE 300 vs 100 m', 'lower trigger altitude => less time under canopy => flightTime shorter', r100.summary.flightTime < r300.summary.flightTime, `flightTime ${r300.summary.flightTime} -> ${r100.summary.flightTime}`);
  rec.num('E7 deploy', 'ALTITUDE 300 vs 100 m', 'impact velocity equal (canopy reaches terminal velocity before 100 m, so the trigger altitude no longer matters)', r300.summary.groundHitVelocity, r100.summary.groundHitVelocity, { rel: 1e-5 }, 'physics: terminal velocity under the same canopy');
  // APOGEE + delay
  await set({ deployEvent: 'APOGEE', deployDelay: 0 });
  const rA = await flyCalm(b); const evA = dep(rA); const apoA = rA.branches[0].events.find((x) => x.type === 'APOGEE');
  rec.flag('E7 deploy', 'APOGEE', 'deployment at apogee (within 0.1 s)', !!evA && Math.abs(evA.time - apoA.time) < 0.1, `${evA && evA.time} vs apogee ${apoA.time}`);
  await set({ deployDelay: 3 });
  const rD = await flyCalm(b); const evD = dep(rD);
  rec.num('E7 deploy', 'APOGEE + 3 s delay', 'deployment time - apogee time (s)', 3, evD.time - rD.branches[0].events.find((x) => x.type === 'APOGEE').time, { abs: 0.1 }, 'time step 0.02 s');
  // NEVER => no deployment, ballistic
  await set({ deployEvent: 'NEVER' });
  const rN = await flyCalm(b);
  rec.flag('E7 deploy', 'NEVER', 'no deployment event and a faster impact than with APOGEE deployment', !dep(rN) && rN.summary.groundHitVelocity > 1.2 * rA.summary.groundHitVelocity, `NEVER ${rN.summary.groundHitVelocity} vs APOGEE ${rA.summary.groundHitVelocity} m/s`);
  // area: bigger canopy => slower descent (read-through of a different recovery property)
  await set({ deployEvent: 'APOGEE', deployDelay: 0, diameter: 0.6 });
  const rBig = await flyCalm(b);
  rec.flag('E7 deploy', 'diameter 0.3 -> 0.6 m', 'impact velocity drops by about half (v ~ 1/sqrt(A)... ratio between 0.4 and 0.65 of the 0.3 m canopy)', rBig.summary.groundHitVelocity / rA.summary.groundHitVelocity > 0.4 && rBig.summary.groundHitVelocity / rA.summary.groundHitVelocity < 0.65, `${rA.summary.groundHitVelocity} -> ${rBig.summary.groundHitVelocity}`);
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E8: material edits (density source = vendored OpenRocket source table, independent of the engine)
function densities() {
  // independent source: the bulk-material table in the vendored OpenRocket SOURCE (Databases.java), not the engine and not the example files
  // (examples carry custom materials that reuse database names with other densities, e.g. a 3D-printing 'Nylon' of 212 kg/m3)
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'vendor', 'openrocket', 'core', 'src', 'main', 'java', 'info', 'openrocket', 'core', 'database', 'Databases.java'), 'utf8');
  const out = new Map();
  for (const m of src.matchAll(/newMaterial\(Material\.Type\.BULK,\s*"([^"]+)",\s*([0-9.]+)/g)) out.set(m[1], parseFloat(m[2]));
  return out;
}
test('E8: changing a component material changes mass by exactly the density ratio and lowers the apogee when heavier', async () => {
  const s0 = rec.rows.length;
  const dens = densities();
  const b = await B.buildRocket(engine, { motor: 'F52', motorOpts: { manufacturer: 'AeroTech' }, delay: null, bodyLen: 0.5 });
  const c0 = (await engine.call('component.get', { docId: b.docId, id: b.body }));
  const p0 = (n) => c0.properties.find((q) => q.name === n);
  const opts = p0('material').options;
  const cur = p0('material').value;
  const known = opts.filter((o) => dens.has(o));
  rec.flag('E8 material', 'BodyTube', 'material is an enum with the database list and a current value', Array.isArray(opts) && opts.includes(cur), `${cur} in ${opts.length} options`);
  const byD = known.sort((x, y) => dens.get(x) - dens.get(y));
  rec.flag('E8 material', 'density source', 'densities of the option materials found in the OpenRocket source table (Databases.java)', byD.length >= 2, 'known: ' + byD.map((k) => k + '=' + dens.get(k)).join(', '));
  const light = byD.includes('Balsa') ? 'Balsa' : byD[0], heavy = byD.includes('Aluminum') ? 'Aluminum' : byD[byD.length - 1];
  const setMat = (m) => engine.call('component.setProperties', { docId: b.docId, id: b.body, properties: { material: m } });
  const massOf = async () => (await engine.call('component.get', { docId: b.docId, id: b.body })).mass;
  const launch = async () => (await engine.call('rocket.get', { docId: b.docId })).summary.launchMass;
  const flight = async () => { const simId = await B.addSim(engine, b.docId, { ...CALM, windSpeedAverage: 0, windSpeedDeviation: 0, launchRodAngle: 0 }); return engine.call('sim.run', { docId: b.docId, simId, maxPoints: 10 }); };
  await setMat(light);
  rec.eq('E8 material', 'BodyTube', `material reads back (${light})`, light, (await engine.call('component.get', { docId: b.docId, id: b.body })).properties.find((q) => q.name === 'material').value);
  const mL = await massOf(), LL = await launch(), fL = await flight();
  await setMat(heavy);
  rec.eq('E8 material', 'BodyTube', `material reads back (${heavy})`, heavy, (await engine.call('component.get', { docId: b.docId, id: b.body })).properties.find((q) => q.name === 'material').value);
  const mH = await massOf(), LH = await launch(), fH = await flight();
  rec.num('E8 material', `BodyTube ${light} -> ${heavy}`, 'component mass ratio == density ratio (densities from the OpenRocket source table, not from the engine)', dens.get(heavy) / dens.get(light), mH / mL, { rel: 1e-9 }, 'tube mass = pi (ro^2 - ri^2) L rho');
  rec.num('E8 material', `BodyTube ${light} -> ${heavy}`, 'rocket launchMass change == component mass change (kg)', mH - mL, LH - LL, { rel: 1e-9, abs: 1e-12 });
  rec.flag('E8 material', `BodyTube ${light} -> ${heavy}`, 'heavier tube lowers the apogee (same motor, same drag)', fH.summary.maxAltitude < fL.summary.maxAltitude, `${fL.summary.maxAltitude} -> ${fH.summary.maxAltitude}`);
  await setMat(light);
  rec.num('E8 material', `BodyTube ${heavy} -> ${light}`, 'switching back restores the mass exactly', mL, await massOf(), { rel: 1e-12 });
  rec.num('E8 material', `BodyTube ${heavy} -> ${light}`, 'switching back restores the apogee exactly', fL.summary.maxAltitude, (await flight()).summary.maxAltitude, { rel: 1e-12 });
  // custom material of a loaded design stays selectable (engine prepends it)
  const d = await engine.call('doc.open', { path: examplePath('A simple model rocket.ork') });
  const tr = (await engine.call('rocket.get', { docId: d.docId })).tree;
  let bad = 0, n = 0;
  (function w(x) { for (const q of x.properties) if (q.name === 'material') { n++; if (!q.options.includes(q.value)) bad++; } x.children.forEach(w); })(tr);
  rec.flag('E8 material', 'A simple model rocket.ork', `all ${n} component materials are contained in their own options list`, n > 0 && bad === 0, `${bad} missing`);
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// E9: wind option props are read without switching the wind model
test('E9: wind options read/write do not switch the wind model type', async () => {
  const s0 = rec.rows.length;
  const d = await engine.call('doc.open', { path: examplePath('A simple model rocket.ork') });
  const sims = await engine.call('sim.list', { docId: d.docId });
  const simId = sims.simulations[0].id;
  const o0 = (await engine.call('sim.getOptions', { docId: d.docId, simId })).options;
  for (let i = 0; i < 3; i++) await engine.call('sim.getOptions', { docId: d.docId, simId });
  const o1 = (await engine.call('sim.getOptions', { docId: d.docId, simId })).options;
  rec.eq('E9 wind', 'A simple model rocket sim0', 'options identical after repeated reads', o0, o1);
  const o2 = (await engine.call('sim.setOptions', { docId: d.docId, simId, options: { windSpeedAverage: 4.5, windDirection: 1.0 } })).options;
  rec.num('E9 wind', 'A simple model rocket sim0', 'windSpeedAverage written and read back (m/s)', 4.5, o2.windSpeedAverage, { rel: 1e-12 });
  rec.num('E9 wind', 'A simple model rocket sim0', 'windDirection written and read back (rad)', 1.0, o2.windDirection, { rel: 1e-12 });
  const mt = Object.keys(o0).filter((k) => /windModel/i.test(k));
  rec.flag('E9 wind', 'options', 'the wind-model type is exposed (so the check below is meaningful)', mt.length > 0, Object.keys(o0).join(','));
  for (const k of mt) rec.eq('E9 wind', 'A simple model rocket sim0', `${k} unchanged by wind-option writes`, o0[k], o2[k]);
  assertNoFailures(rec, s0);
});
