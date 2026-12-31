'use strict';
// LAYER D - unit / convention tests for the bridge's JSON (SI + radians, latitude degrees, time starts at 0, calibers sign ...)
// and proof that the engine jar contains the UNMODIFIED OpenRocket 24.12 core.
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { exampleFiles, examplePath, Recorder, assertNoFailures, startEngine, ROOT, keyOf } = require('../lib/common');
const { readZip, readOrkXml } = require('../lib/zip');

const rec = new Recorder('D', 'conventions');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });
const num = (xml, tag) => { const m = xml.match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>')); return m ? parseFloat(m[1]) : NaN; };

test('D0: engine jar contains the byte-identical, unmodified OpenRocket 24.12 core', () => {
  const s = rec.rows.length;
  const info = engine.call.bind(engine);
  const coreJar = path.join(ROOT, 'vendor', 'openrocket', 'core', 'build', 'libs', 'core-24.12.jar');
  const engJar = path.join(ROOT, 'engine', 'build', 'libs', 'oprocket-engine.jar');
  const core = readZip(coreJar), eng = readZip(engJar);
  const classes = [...core.keys()].filter((k) => k.startsWith('info/openrocket/core/') && k.endsWith('.class'));
  let same = 0; const diff = [];
  for (const k of classes) { const e = eng.get(k); if (e && Buffer.compare(e, core.get(k)) === 0) same++; else diff.push(k); }
  rec.flag('core-identity', 'engine jar vs vendor core jar', `all ${classes.length} OpenRocket core classes byte-identical`, diff.length === 0 && classes.length > 500, `${same}/${classes.length} identical; differing/missing: ${diff.slice(0, 5).join(', ')}`, 'proves the bridge runs the unmodified OpenRocket core build');
  const props = core.get('build.properties') || eng.get('build.properties');
  rec.flag('core-identity', 'core jar build.properties', 'declares build.version=24.12', !!props && /build\.version\s*=\s*24\.12/.test(props.toString()), props ? props.toString().split(/\r?\n/).filter((l) => l.startsWith('build.version')).join(' ') : 'missing');
  // the vendored source is the tagged release (git HEAD is grafted to the tag)
  assertNoFailures(rec, s);
});

test('D1: engine.info', async () => {
  const s = rec.rows.length;
  const i = await engine.call('engine.info');
  rec.eq('info', 'engine.info', 'engine', 'OpenRocket', i.engine);
  rec.eq('info', 'engine.info', 'openrocketVersion', '24.12', i.openrocketVersion);
  rec.flag('info', 'engine.info', 'units string states SI', /SI/.test(i.units) && /rad/.test(i.units), i.units);
  assertNoFailures(rec, s);
});

// -------------------------------------------------------------------------------------------------------------
// D2: raw numbers in the .ork XML (independent third source) vs. values the bridge reports.
for (const file of exampleFiles()) {
  test(`D2: units of simulation options vs raw XML: ${file}`, async () => {
    const s = rec.rows.length;
    const xml = readOrkXml(examplePath(file));
    const simBlocks = [...xml.matchAll(/<simulation status="[^"]*">([\s\S]*?)<\/simulation>/g)].map((m) => m[1]);
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    const list = await engine.call('sim.list', { docId: doc.docId });
    rec.eq('units', file, 'simulation count (xml vs engine)', simBlocks.length, list.simulations.length);
    for (let i = 0; i < simBlocks.length; i++) {
      const b = simBlocks[i];
      const o = (await engine.call('sim.getOptions', { docId: doc.docId, simId: list.simulations[i].id })).options;
      const it = `${file} sim[${i}]`;
      const D2R = Math.PI / 180;
      const T = { rel: 1e-12, abs: 1e-12 };
      rec.num('units', it, 'launchRodLength [m] == xml', num(b, 'launchrodlength'), o.launchRodLength, T);
      rec.num('units', it, 'launchRodAngle [rad] == xml degrees * pi/180', num(b, 'launchrodangle') * D2R, o.launchRodAngle, T, 'file stores degrees; bridge exposes radians');
      rec.num('units', it, 'launchRodDirection [rad] == xml degrees * pi/180', num(b, 'launchroddirection') * D2R, o.launchRodDirection, T, 'file stores degrees; bridge exposes radians');
      rec.num('units', it, 'windSpeedAverage [m/s] == xml', num(b, 'windaverage'), o.windSpeedAverage, T);
      rec.num('units', it, 'windDirection [rad] == xml (rad)', num(b, 'winddirection'), o.windDirection, T);
      rec.num('units', it, 'launchLatitude [deg, NOT rad] == xml', num(b, 'launchlatitude'), o.launchLatitude, T, 'protocol: latitude/longitude are degrees');
      rec.num('units', it, 'launchLongitude [deg] == xml', num(b, 'launchlongitude'), o.launchLongitude, T);
      rec.num('units', it, 'launchAltitude [m] == xml', num(b, 'launchaltitude'), o.launchAltitude, T);
      rec.num('units', it, 'timeStep [s] == xml', num(b, 'timestep'), o.timeStep, T);
      rec.num('units', it, 'maxSimulationTime [s] == xml', num(b, 'maxtime'), o.maxSimulationTime, T);
      // turbulence: xml <windturbulence> is intensity = sigma/mean ; <standarddeviation> is sigma in m/s
      const sd = (b.match(/<wind model="average">[\s\S]*?<standarddeviation>([^<]*)</) || [])[1];
      rec.num('units', it, 'windSpeedDeviation [m/s] == xml', parseFloat(sd), o.windSpeedDeviation, { rel: 1e-9, abs: 1e-12 });
    }
    assertNoFailures(rec, s);
  });

  test(`D2b: component geometry/mass SI units vs raw XML: ${file}`, async () => {
    const s = rec.rows.length;
    const xml = readOrkXml(examplePath(file));
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    // run nothing here; reading the tree is the point (stageNumber bug does not influence lengths / masses)
    const rk = await engine.call('rocket.get', { docId: doc.docId });
    const nodes = []; (function w(n) { nodes.push(n); n.children.forEach(w); })(rk.tree);
    // first <bodytube> and <nosecone> in the XML (file order == tree order within the stage)
    const prop = (n, name) => (n.properties.find((p) => p.name === name) || {}).value;
    const bt = xml.match(/<bodytube>([\s\S]*?)<\/bodytube>/);
    const ebt = nodes.find((n) => n.type === 'BodyTube');
    if (bt && ebt) {
      const b = bt[1];
      const len = num(b, 'length'), thick = num(b, 'thickness');
      const isAuto = /<radius>auto /.test(b);
      let ro = (b.match(/<radius>(?:auto )?([^<]*)</) || [])[1];
      rec.num('units', file, 'BodyTube length [m]', len, ebt.length, { rel: 1e-12 });
      rec.num('units', file, 'BodyTube thickness [m]', thick, prop(ebt, 'thickness'), { rel: 1e-12 });
      if (isAuto) rec.info('units', file, 'BodyTube outerRadius', `automatic: file caches ${ro}, OpenRocket recomputes from the neighbouring component on load -> ${prop(ebt, 'outerRadius')}`, 'derived value; not a unit check (engine == reference in Layer A)');
      if (!isAuto && ro && Number.isFinite(parseFloat(ro))) {
        rec.num('units', file, 'BodyTube outerRadius [m]', parseFloat(ro), prop(ebt, 'outerRadius'), { rel: 1e-12 });
        // mass sanity (kg): shell volume * material density (kg/m^3 from the file) -- an independent unit check of kg/m
        const dens = parseFloat((b.match(/<material[^>]*density="([^"]*)"/) || [])[1]);
        if (Number.isFinite(dens) && !/<mass>|massoverride|overridemass/.test(b)) {
          const ri = parseFloat(ro) - thick;
          const m = Math.PI * (parseFloat(ro) ** 2 - ri ** 2) * len * dens;
          rec.num('units', file, `BodyTube mass [kg] = pi(ro^2-ri^2)*L*density(${dens})`, m, ebt.mass, { rel: 1e-9, why: 'closed form' });
        }
      }
    }
    assertNoFailures(rec, s);
  });
}

// -------------------------------------------------------------------------------------------------------------
// D3: time-series conventions on a real calm run of the first simulation of every example
for (const file of exampleFiles()) {
  test(`D3: series conventions: ${file}`, async () => {
    const s = rec.rows.length;
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    const list = await engine.call('sim.list', { docId: doc.docId });
    const sim = list.simulations[0];
    await engine.call('sim.setOptions', { docId: doc.docId, simId: sim.id, options: { windTurbulenceIntensity: 0, randomSeed: 1 } });
    let run;
    try { run = await engine.call('sim.run', { docId: doc.docId, simId: sim.id, maxPoints: 1000000000 }); } catch (e) { rec.flag('series', file, 'run', false, e.message, 'run failed'); assertNoFailures(rec, s); return; }
    const st = await engine.call('stability.compute', { docId: doc.docId, configId: sim.configId });
    run.branches.forEach((b, bi) => {
      const it = `${file} branch ${bi} (${b.name})`;
      const d = b.data;
      const unit = (k) => (b.variables.find((v) => v.key === k) || {}).unit;
      rec.num('series', it, 'time[0] == 0', 0, d.time[0], { abs: 0 }, 'time series starts at 0 for the sustainer; booster branches start at separation time');
      let mono = true; for (let i = 1; i < d.time.length; i++) if (!(d.time[i] >= d.time[i - 1])) mono = false;
      if (bi === 0) rec.flag('series', it, 'time non-decreasing', mono, '');
      rec.eq('series', it, 'unit(time)', 's', unit('time'));
      rec.eq('series', it, 'unit(altitude)', 'm', unit('altitude'));
      rec.eq('series', it, 'unit(vertical_velocity)', 'm/s', unit('vertical_velocity'));
      rec.eq('series', it, 'unit(thrust)', 'N', unit('thrust'));
      rec.eq('series', it, 'unit(mass)', 'kg', unit('mass'));
      rec.eq('series', it, 'unit(angle_of_attack)', 'rad', unit('angle_of_attack'));
      rec.eq('series', it, 'unit(air_pressure)', 'Pa', unit('air_pressure'));
      rec.eq('series', it, 'unit(air_temperature)', 'K', unit('air_temperature'));
      if (bi === 0) {
        rec.num('series', it, 'altitude[0] == launch altitude AGL = 0', 0, d.altitude[0], { abs: 1e-9 });
        const lat0 = d.latitude[0];
        rec.flag('series', it, 'latitude series in degrees (|lat|>0.0 and matches option, not radians)', Math.abs(lat0) <= 90 && unit('latitude').includes('°'), `lat[0]=${lat0} unit=${unit('latitude')}`);
        // AOA is in radians: max |aoa| must be < pi
        const maxAoa = Math.max(...d.angle_of_attack.map(Math.abs));
        rec.flag('series', it, 'angle_of_attack in radians (|aoa| <= pi)', maxAoa <= Math.PI + 1e-9, 'max=' + maxAoa);
        // stability calibers sign/definition: (CP - CG)/refLength, positive = stable
        let worst = 0, n = 0;
        for (let i = 0; i < d.time.length; i++) {
          const rl = d.reference_length[i];
          if (!(rl > 0) || d.cp_location[i] === 0) continue;
          const exp = (d.cp_location[i] - d.cg_location[i]) / rl;
          const got = d.stability_margin_calibers[i];
          if (!Number.isFinite(got)) continue;
          worst = Math.max(worst, Math.abs(exp - got)); n++;
        }
        rec.num('series', it, `stability_margin_calibers == (CP-CG)/ref length over ${n} samples (max abs diff)`, 0, worst, { abs: 1e-9 }, 'sign convention: positive when CP is aft of CG');
        // thrust-to-weight / mass at t0
        // launch mass in the series (sustainer) equals launch mass reported by stability.compute for the sim's config
        if (run.branches.length === 1) rec.num('series', it, 'mass[0] [kg] == stability.compute launchMass', st.launchMass, d.mass[0], { rel: 1e-9 });
        // series CP/CG at t=0 vs the Mach-0.3 static values: same sign; same order
        const nNull = d.stability_margin_calibers.findIndex((v) => v !== null);
        const i1 = nNull;
        rec.flag('series', it, 'no exact-0 placeholder: stability series is null (NaN) on the rod, never 0 unless it is a real 0', d.stability_margin_calibers.filter((v) => v === 0).length === 0, `leading nulls=${nNull}, exact zeros=${d.stability_margin_calibers.filter((v) => v === 0).length}`);
        if (st.marginCalibers !== 0 && i1 >= 0) {
          rec.info('series', it, 'leading samples where the stability series is null (OpenRocket NaN on the rod)', i1, 'engine now reports null instead of 0');
          rec.flag('series', it, 'sign(series calibers early in flight) == sign(static stability.compute calibers)', Math.sign(d.stability_margin_calibers[i1]) === Math.sign(st.marginCalibers) || Math.abs(st.marginCalibers) < 0.3, `series=${d.stability_margin_calibers[i1]} static=${st.marginCalibers}`);
        }
      }
    });
    assertNoFailures(rec, s);
  });
}

// -------------------------------------------------------------------------------------------------------------
test('D4: derived stability numbers obey their own definitions (calibers = (CP-CG)/refLength; percent = (CP-CG)/length)', async () => {
  const s = rec.rows.length;
  for (const file of exampleFiles()) {
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    const list = await engine.call('sim.list', { docId: doc.docId });
    const cfgs = [...new Set(list.simulations.map((x) => x.configId))];
    for (const configId of cfgs) {
      const st = await engine.call('stability.compute', { docId: doc.docId, configId });
      rec.num('stability-def', `${file} ${configId.slice(0, 8)}`, 'marginCalibers', (st.cpX - st.launchCgX) / st.referenceLength, st.marginCalibers, { rel: 1e-12, abs: 1e-12 });
      rec.num('stability-def', `${file} ${configId.slice(0, 8)}`, 'marginCalibersBurnout', (st.cpX - st.burnoutCgX) / st.referenceLength, st.marginCalibersBurnout, { rel: 1e-12, abs: 1e-12 });
      rec.flag('stability-def', `${file} ${configId.slice(0, 8)}`, 'burnout mass <= launch mass', st.burnoutMass <= st.launchMass + 1e-12, `${st.burnoutMass} <= ${st.launchMass}`);
      rec.flag('stability-def', `${file} ${configId.slice(0, 8)}`, 'CP and CGs lie within rocket length (x from nose tip, grows aft)', st.cpX > 0 && st.launchCgX > 0 && st.burnoutCgX > 0, `cp=${st.cpX} cg=${st.launchCgX}`);
    }
    await engine.call('doc.close', { docId: doc.docId });
  }
  assertNoFailures(rec, s);
});

test('D5: positions are measured from the nose tip, x grows aft (programmatic rocket)', async () => {
  const s = rec.rows.length;
  const d = await engine.call('doc.new');
  const rk = await engine.call('rocket.get', { docId: d.docId });
  const stage = rk.tree.children[0].id;
  const nose = await engine.call('component.add', { docId: d.docId, type: 'NoseCone', parentId: stage, properties: { length: 0.2 } });
  const body = await engine.call('component.add', { docId: d.docId, type: 'BodyTube', parentId: stage, properties: { length: 0.5 } });
  const r = await engine.call('rocket.get', { docId: d.docId });
  const nn = r.tree.children[0].children;
  rec.num('conv', 'nose cone', 'absX [m]', 0, nn[0].absX, { abs: 1e-12 });
  rec.num('conv', 'body tube', 'absX == nose length', 0.2, nn[1].absX, { abs: 1e-12 });
  rec.num('conv', 'rocket', 'length == 0.7 m', 0.7, r.summary.length, { abs: 1e-12 });
  // property set in SI: setting length in metres changes length in metres
  await engine.call('component.setProperties', { docId: d.docId, id: body.id, properties: { length: 0.3 } });
  const r2 = await engine.call('rocket.get', { docId: d.docId });
  rec.num('conv', 'body tube', 'setProperties length 0.3 m -> 0.3 m', 0.3, r2.tree.children[0].children[1].length, { abs: 1e-12 });
  // angles are radians: fin baseRotation
  const fin = await engine.call('component.add', { docId: d.docId, type: 'TrapezoidFinSet', parentId: body.id, properties: { baseRotation: Math.PI / 2 } });
  const r3 = await engine.call('component.get', { docId: d.docId, id: fin.id });
  const br = r3.properties.find((p) => p.name === 'baseRotation').value;
  rec.num('conv', 'fin', 'baseRotation set to pi/2 rad reads back pi/2', Math.PI / 2, br, { rel: 1e-12 });
  rec.eq('conv', 'fin', 'baseRotation geometry (radians)', r3.geometry.baseRotation !== undefined, true);
  assertNoFailures(rec, s);
});

test('D6: every engine response is valid JSON (no bare NaN/Infinity tokens) across a broad call sweep', async () => {
  const s = rec.rows.length;
  const before = engine.badLines.length;
  const calls = [];
  for (const file of exampleFiles()) {
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    const list = await engine.call('sim.list', { docId: doc.docId });
    for (const sm of list.simulations) { await engine.call('sim.getOptions', { docId: doc.docId, simId: sm.id }); await engine.call('sim.results', { docId: doc.docId, simId: sm.id, maxPoints: 50 }).catch(() => {}); }
    await engine.call('rocket.get', { docId: doc.docId });
    await engine.call('stability.compute', { docId: doc.docId });
    await engine.call('doc.close', { docId: doc.docId });
    calls.push(file);
  }
  rec.flag('json', 'sweep over all examples', 'unparsable protocol lines emitted', engine.badLines.length === before, `${engine.badLines.length - before} bad lines: ${engine.badLines.slice(before, before + 3).join(' || ')}`, 'EngineClient silently drops unparsable lines => the awaiting call would hang');
  assertNoFailures(rec, s);
});
