'use strict';
// LAYER A - bridge fidelity (strict).
// engine (JSON-RPC bridge) vs. INDEPENDENT reference harness (OpenRocket core API directly) for every example .ork.
// Expectation: bit-identical (we allow rel 1e-9 + abs 1e-12 to be robust against JSON text round trip, observed error is reported).
const { test, before, after } = require('node:test');
const { exampleFiles, examplePath, loadRef, keyOf, Recorder, assertNoFailures, startEngine } = require('../lib/common');

const rec = new Recorder('A', 'bridge-fidelity');
const TOL = { rel: 1e-9, abs: 1e-12, why: 'bit-identical expected; 1e-9 rel guards JSON text round-trip only' };
const SEED = 12345; // same seed as reference harness CALM_SEED
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

const SUMMARY_KEYS = ['maxAltitude', 'maxVelocity', 'maxAcceleration', 'maxMach', 'timeToApogee', 'flightTime', 'groundHitVelocity', 'launchRodVelocity', 'deploymentVelocity', 'optimumDelay'];

/** Compare one scalar. The reference harness serialises NaN/Inf as null; since the engine fix the bridge must ALSO emit null (never 0). Returns 'nan' for such values. */
function cmpScalar(group, item, metric, ref, eng, tol = TOL) {
  if (ref === null || ref === undefined) {
    const ok = eng === null;
    rec.flag(group, item, metric + ' [reference is NaN -> engine must be null, not 0]', ok, 'engine=' + eng, 'NaN/Inf must be reported as JSON null (engine fix #6); 0 would be indistinguishable from a real zero');
    return 'nan';
  }
  rec.num(group, item, metric, ref, eng, tol);
  return 'num';
}

function compareSummary(group, item, refSum, engSum) {
  let nan = 0;
  for (const k of SUMMARY_KEYS) if (cmpScalar(group, item, k, refSum[k], engSum[k]) === 'nan') nan++;
  return nan;
}

function compareEvents(group, item, refEv, engEv) {
  const okLen = rec.eq(group, item, 'event count', refEv.length, engEv.length);
  if (!okLen) return;
  const types = rec.eq(group, item, 'event type sequence', refEv.map((e) => e.type), engEv.map((e) => e.type));
  let maxT = 0, srcOk = true, labelOk = true;
  for (let i = 0; i < refEv.length; i++) {
    maxT = Math.max(maxT, Math.abs(refEv[i].time - engEv[i].time));
    if ((refEv[i].source ?? null) !== (engEv[i].source ?? null)) srcOk = false;
    if (refEv[i].label !== engEv[i].label) labelOk = false;
  }
  rec.num(group, item, 'event times (max abs diff, s)', 0, maxT, { abs: 1e-12, rel: 0 });
  rec.flag(group, item, 'event source names', srcOk, '');
  rec.flag(group, item, 'event labels', labelOk, '');
  return types;
}

/** Full-resolution series comparison. Returns count of reference-NaN samples that the engine reported as null. */
function compareSeries(group, item, refBranch, engBranch) {
  let nanMapped = 0;
  const refKeys = refBranch.types.map((t) => keyOf(t.name));
  const uniq = new Set(refKeys);
  rec.flag(group, item, 'variable keys unique after key mangling', uniq.size === refKeys.length, refKeys.length - uniq.size + ' collisions', 'Two OpenRocket variables mapping to the same bridge key would silently overwrite each other');
  const engKeys = engBranch.variables.map((v) => v.key);
  rec.eq(group, item, 'variable key set', [...refKeys].sort(), [...engKeys].sort());
  rec.eq(group, item, 'branch point count', refBranch.length, engBranch.points);
  let worst = 0, worstVar = '', samples = 0, lenBad = [];
  for (const t of refBranch.types) {
    const k = keyOf(t.name);
    if (k === 'computation_time') continue; // wall-clock time of the solver step, not physics; differs run to run by definition
    const r = refBranch.data[t.name];
    const e = engBranch.data[k];
    if (!e) continue;
    if (r.length !== e.length) { lenBad.push(k + `(${r.length} vs ${e.length})`); continue; }
    for (let i = 0; i < r.length; i++) {
      samples++;
      if (r[i] === null || r[i] === undefined) { if (e[i] !== null) { worst = Infinity; worstVar = k + '@' + i + ' (reference NaN, engine ' + e[i] + ')'; } else nanMapped++; continue; }
      if (typeof e[i] !== 'number') { worst = Infinity; worstVar = k + '@' + i + ' (reference ' + r[i] + ', engine ' + e[i] + ')'; continue; }
      const ae = Math.abs(r[i] - e[i]);
      const scale = Math.max(Math.abs(r[i]), Math.abs(e[i]));
      const re = ae <= TOL.abs ? 0 : ae / scale;
      if (re > worst) { worst = re; worstVar = k + '@' + i; }
    }
    // unit / symbol metadata
    const ev = engBranch.variables.find((v) => v.key === k);
    if (ev && (ev.name !== t.name || ev.symbol !== t.symbol || ev.unit !== t.unit)) lenBad.push(k + ' meta mismatch ' + JSON.stringify([t, ev]));
  }
  rec.flag(group, item, 'series lengths/metadata match for every variable', lenBad.length === 0, lenBad.join(', '));
  rec.num(group, item, `series max rel err over ${refBranch.types.length} vars x ${refBranch.length} samples (worst ${worstVar})`, 0, worst, TOL);
  return nanMapped;
}

function compareFlight(group, item, refFlight, eng, nanTally) {
  rec.eq(group, item, 'branch count', refFlight.branchCount, eng.branches.length);
  nanTally.summary += compareSummary(group, item, refFlight.summary, eng.summary);
  rec.eq(group, item, 'warnings (distinct texts)', [...new Set(refFlight.warnings)].sort(), [...new Set(eng.warnings)].sort());
  rec.eq(group, item, 'warnings not duplicated (reference list == engine list)', refFlight.warnings, eng.warnings, 'BUG: Bridge.simResultsObj adds fd.getWarningSet() AND s.getSimulatedWarnings() which are the same set => every warning appears twice');
  const n = Math.min(refFlight.branches.length, eng.branches.length);
  for (let b = 0; b < n; b++) {
    const rb = refFlight.branches[b], eb = eng.branches[b];
    const g = `${item} / branch ${b} "${rb.name}"`;
    rec.eq(group, g, 'branch name', rb.name, eb.name);
    compareEvents(group, g, rb.events, eb.events);
    if (rb.types) nanTally.series += compareSeries(group, g, rb, eb);
  }
}

function flatten(node, out = []) { out.push(node); for (const c of node.children) flatten(c, out); return out; }

const files = exampleFiles();
for (const file of files) {
  test(`A: ${file}`, { timeout: 600000 }, async () => {
    const start = rec.rows.length;
    const ref = loadRef(file);
    rec.flag('load', file, 'reference harness produced data', !ref.fatal, ref.fatal || 'ok');
    const doc = await engine.call('doc.open', { path: examplePath(file) });
    rec.eq('load', file, 'rocket name', ref.rocketName, doc.name);
    rec.eq('load', file, 'simulation count', ref.simulations.length, doc.simulationCount);
    rec.eq('load', file, 'loader warnings count', ref.loadWarnings.length, doc.loadWarnings.length);
    const docId = doc.docId;

    {
    // Static numbers are taken on a SEPARATE pristine document, before any simulation: (1) rocket.get mutates the design (bridge bug #1,
    // see c-introspection test) and (2) in OpenRocket itself a simulation run can change CG of a configuration (reproduced by the independent
    // reference: ref.StateProbe, Dual parachute deployment cfg1), so the reference numbers (taken before simulating) must be compared pre-simulation.
    const docS = await engine.call('doc.open', { path: examplePath(file) });
    const docId = docS.docId;
    // ---- rocket / stability / mass --------------------------------------------------------------------------
    // Order mirrors the reference harness exactly: per-config stability first (first computation), then the selected-config summary.
    // (OpenRocket core itself returns a slightly different launch CG on the 2nd computation for cfg1 of "Dual parachute deployment": ref.StateProbe.)
    for (const c of ref.configs) {
      if (!c.stability) { rec.flag('stability', file + ' cfg ' + c.id, 'reference stability computed', false, c.stabilityError); continue; }
      let st;
      try { st = await engine.call('stability.compute', { docId, configId: c.id, mach: 0.3, aoaDeg: 0 }); } catch (e) { rec.flag('stability', file + ' cfg ' + c.id, 'stability.compute call', false, e.message); continue; }
      const it = `${file} cfg ${c.name}`;
      for (const k of ['cpX', 'cnAlpha', 'launchCgX', 'burnoutCgX', 'launchMass', 'burnoutMass', 'referenceLength', 'marginCalibers', 'marginCalibersBurnout', 'marginPercentLength']) {
        const rkey = { referenceLength: 'refLength' }[k] || k;
        cmpScalar('stability', it, k, c.stability[rkey], st[k]);
      }
    }
    const rk = await engine.call('rocket.get', { docId });
    rec.eq('stability', file, 'stage count', ref.stageCount, rk.summary.stageCount);
    rec.eq('stability', file, 'selected config id', ref.selectedConfigId, rk.summary.configId);
    const sel = ref.selectedStability;
    const S = rk.summary;
    for (const [rk_, ek, label] of [['launchMass', 'launchMass'], ['burnoutMass', 'burnoutMass'], ['structureMass', 'structureMass'], ['launchCgX', 'launchCgX'], ['burnoutCgX', 'burnoutCgX'], ['cpX', 'cpX'], ['marginCalibers', 'stabilityCalibers'], ['marginCalibersBurnout', 'stabilityCalibersBurnout'], ['refLength', 'referenceLength'], ['length', 'length']]) {
      cmpScalar('stability', file + ' (rocket.get summary)', ek, sel[rk_], S[ek]);
    }
    rec.eq('stability', file, 'hasMotors', sel.hasMotors, S.hasMotors);
    // default-argument call must equal explicit Mach 0.3 / AOA 0 (GUI convention)
    const stDef = await engine.call('stability.compute', { docId });
    const stExp = await engine.call('stability.compute', { docId, mach: 0.3, aoaDeg: 0 });
    rec.num('stability', file, 'default stability.compute == Mach0.3/AOA0 (cpX)', stExp.cpX, stDef.cpX, TOL);
    rec.num('stability', file, 'default stability.compute == Mach0.3/AOA0 (marginCalibers)', stExp.marginCalibers, stDef.marginCalibers, TOL);

    // component mass / CG / position
    const nodes = new Map(flatten(rk.tree).map((n) => [n.id, n]));
    rec.eq('mass', file, 'component count', ref.components.length, nodes.size);
    let worstM = 0, worstWhat = '';
    for (const rc of ref.components) {
      const n = nodes.get(rc.id);
      if (!n) { rec.flag('mass', file, 'component ' + rc.name + ' present', false, 'missing id ' + rc.id); continue; }
      const pairs = [['length', rc.length, n.length], ['mass', rc.mass, n.mass], ['totalMass', rc.totalMass, n.totalMass], ['cg.x', rc.cg && rc.cg.x, n.cg && n.cg.x], ['cg.weight', rc.cg && rc.cg.weight, n.cg && n.cg.weight], ['absX', rc.absX, n.absX]];
      for (const [nm, a, b] of pairs) {
        if (a == null) continue;
        const ae = Math.abs(a - b); const re = ae <= 1e-12 ? 0 : ae / Math.max(Math.abs(a), Math.abs(b));
        if (re > worstM) { worstM = re; worstWhat = rc.name + '.' + nm; }
      }
      rec.eq('mass', file, rc.name + ' type', rc.type, n.type);
    }
    rec.num('mass', file, `component length/mass/CG/position max rel err over ${ref.components.length} components (worst ${worstWhat})`, 0, worstM, TOL);

    }

    // ---- simulations -----------------------------------------------------------------------------------------
    const list = await engine.call('sim.list', { docId });
    rec.eq('sim', file, 'simulation count (sim.list)', ref.simulations.length, list.simulations.length);
    const nanTally = { summary: 0, series: 0 };
    for (let i = 0; i < ref.simulations.length; i++) {
      const rs = ref.simulations[i];
      const es = list.simulations[i];
      const item = `${file} / sim[${i}] "${rs.name}"`;
      rec.eq('sim', item, 'name', rs.name, es.name);
      rec.eq('sim', item, 'configId', rs.configId, es.configId);
      rec.eq('sim', item, 'status before run', rs.status, es.status);

      // (1) stored (loaded) data as exposed by the bridge, before any run
      if (rs.stored) {
        const stored = await engine.call('sim.results', { docId, simId: es.id, maxPoints: 1000000000 });
        compareFlight('sim-stored', item + ' [stored data as loaded]', rs.stored, stored, nanTally);
      } else {
        rec.flag('sim-stored', item, 'no stored data in file (both sides)', true, 'engine summary=' + JSON.stringify(es.summary));
      }

      // (2) options as the bridge reports them vs core getters
      const go = await engine.call('sim.getOptions', { docId, simId: es.id });
      const o = go.options, ro = rs.options;
      for (const k of ['launchRodLength', 'launchRodAngle', 'launchRodDirection', 'windSpeedAverage', 'windSpeedDeviation', 'windTurbulenceIntensity', 'windDirection', 'launchAltitude', 'launchLatitude', 'launchLongitude', 'timeStep', 'maxSimulationTime', 'maximumStepAngle']) {
        rec.num('options', item, k, ro[k], o[k], TOL);
      }
      rec.eq('options', item, 'launchIntoWind', ro.launchIntoWind, o.launchIntoWind);
      rec.eq('options', item, 'windModelType', ro.windModelType, o.windModelType);
      rec.eq('options', item, 'geodeticComputation', ro.geodeticComputation, o.geodeticComputation);

      // (3) deterministic re-simulation: calm wind + fixed seed on both sides
      const so = await engine.call('sim.setOptions', { docId, simId: es.id, options: { windTurbulenceIntensity: 0, randomSeed: SEED } });
      rec.num('options', item, 'windSpeedDeviation after windTurbulenceIntensity=0', rs.calmOptions.windSpeedDeviation, so.options.windSpeedDeviation, TOL);
      let run = null, runErr = null;
      try { run = await engine.call('sim.run', { docId, simId: es.id, maxPoints: 1000000000 }); } catch (e) { runErr = e; }
      const rc = rs.calm;
      if (!rc.ok) {
        rec.flag('sim-run', item, 'reference run failed -> engine run also fails (same message)', !!runErr && rc.error.includes(runErr.message), `ref: ${rc.error} | engine: ${runErr ? runErr.message : 'OK (no error)'}`, 'failure parity (e.g. scripts/extensions)');
        if (!runErr && rc.flight) compareFlight('sim-run', item + ' [calm re-run, partial]', rc.flight, run, nanTally);
        continue;
      }
      if (runErr) { rec.flag('sim-run', item, 'engine run succeeded', false, runErr.message); continue; }
      compareFlight('sim-run', item + ' [calm re-run]', rc.flight, run, nanTally);

      // (4) second identical run must reproduce itself (bridge does not leak state between runs)
      const run2 = await engine.call('sim.run', { docId, simId: es.id, maxPoints: 1000000000, series: false });
      rec.num('determinism', item, 'rerun maxAltitude == first run', run.summary.maxAltitude, run2.summary.maxAltitude, { rel: 0, abs: 0 });
      rec.num('determinism', item, 'rerun flightTime == first run', run.summary.flightTime, run2.summary.flightTime, { rel: 0, abs: 0 });
      const rc2 = rs.calm2.flight;
      rec.num('determinism', item, 'reference rerun maxAltitude == reference first run', rc.flight.summary.maxAltitude, rc2.summary.maxAltitude, { rel: 0, abs: 0 }, 'oracle self-consistency');

      // (5) down-sampling picks TRUE samples, keeps first and last
      for (const mp of [undefined, 100, 7, 1]) {
        if (mp !== undefined && i > 0) continue; // extra sizes only for the first sim of each example (keeps runtime sane)
        const lim = await engine.call('sim.results', { docId, simId: es.id, ...(mp ? { maxPoints: mp } : {}), variables: ['time', 'altitude', 'vertical_velocity', 'thrust'] });
        const maxPoints = mp || 800;
        for (let b = 0; b < lim.branches.length; b++) {
          const full = run.branches[b];
          const lb = lim.branches[b];
          const n = full.points;
          if (!full.data || !lb.data) continue;
          const stride = Math.max(1, Math.ceil(n / maxPoints));
          const idx = []; for (let k = 0; k < n; k += stride) idx.push(k); if ((n - 1) % stride !== 0) idx.push(n - 1);
          let ok = true, why = '';
          for (const key of ['time', 'altitude', 'vertical_velocity', 'thrust']) {
            if (!full.data[key]) continue;
            const got = lb.data[key];
            const want = idx.map((k) => full.data[key][k]);
            if (!got || got.length !== want.length || got.some((v, q) => v !== want[q])) { ok = false; why = key + ' mismatch'; }
          }
          rec.flag('downsample', `${item} branch ${b} maxPoints=${maxPoints}`, 'points are exact samples of full series, last kept', ok, `n=${n} stride=${stride} kept=${idx.length} ${why}`);
          rec.flag('downsample', `${item} branch ${b} maxPoints=${maxPoints}`, 'kept<=maxPoints+1 and last sample == final sample', lb.data.time.length <= maxPoints + 1 && lb.data.time[lb.data.time.length - 1] === full.data.time[n - 1], `kept=${lb.data.time.length}`);
          rec.num('downsample', `${item} branch ${b} maxPoints=${maxPoints}`, 'reported points == full length', n, lb.points, { rel: 0, abs: 0 });
          rec.eq('downsample', `${item} branch ${b} maxPoints=${maxPoints}`, 'events unaffected by down-sampling', full.events, lb.events);
        }
      }
    }
    rec.info('nan-mapping', file, 'NaN reported as null (faithful)', `summary fields: ${nanTally.summary}, series samples: ${nanTally.series}`, 'reference NaN == engine null in every one of these (checked above); previously mapped to 0');
    assertNoFailures(rec, start);
  });
}
