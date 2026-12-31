'use strict';
// LAYER B - stored-results regression (loose, with analysis).
//
// The flight results saved inside the .ork examples are ONE realization of OpenRocket's seeded pink-noise wind
// (turbulence intensity 0.1 => sigma = 0.2 m/s on a 2 m/s mean wind in every example). The wind seed is NOT stored in the file
// (SimulationOptions.randomSeed = new Random().nextInt() at load; PinkNoiseWindModel seed is a final field fixed at construction), so every
// load + re-run is a different realization. We therefore compare the stored numbers with the ENSEMBLE of re-simulations
// (engine and independent reference) and quantify:
//   B1 loader fidelity   : raw XML attributes  vs  what the bridge reports for the loaded (not re-run) data
//   B2 stored vs re-sim  : stored value vs ensemble mean (engine), with documented tolerances + z-score
//   B3 engine vs oracle  : engine ensemble vs reference ensemble must be statistically indistinguishable
//   B4 version drift     : seed/wind-insensitive quantities (rod velocity, ignition/liftoff/burnout times) of stored vs re-run
const { test, before, after } = require('node:test');
const { exampleFiles, examplePath, loadRef, Recorder, assertNoFailures, startEngine } = require('../lib/common');
const { readOrkXml } = require('../lib/zip');

const REPS = Number(process.env.B_REPS || 6);
const rec = new Recorder('B', 'stored-regression');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

// Documented tolerances (relative) for |re-simulation mean - stored|. Chosen from the observed worst cases across all examples
// (see REPORT.md) with headroom; the physical justification is the turbulence realization (sigma_wind = 0.2 m/s).
const TOL = {
  maxAltitude: 0.01,       // observed worst ~0.41%
  maxVelocity: 0.01,       // ~0.12%
  maxAcceleration: 0.02,   // ~0.7% (motor thrust curve + rod-exit wind effects)
  maxMach: 0.01,
  timeToApogee: 0.015,     // ~0.75% ; apogee time is a flat optimum, noisy under wind
  flightTime: 0.025,       // ~1.4% ; depends on descent drift/parachute timing
  groundHitVelocity: 0.05, // landing speed in turbulent descent
  launchRodVelocity: 0.005 // ~0.05% ; essentially wind independent
};
const METRICS = Object.keys(TOL);
const XML_ATTR = { maxAltitude: 'maxaltitude', maxVelocity: 'maxvelocity', maxAcceleration: 'maxacceleration', maxMach: 'maxmach', timeToApogee: 'timetoapogee', flightTime: 'flighttime', groundHitVelocity: 'groundhitvelocity', launchRodVelocity: 'launchrodvelocity' };

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)); };

for (const file of exampleFiles()) {
  test(`B: ${file}`, { timeout: 1200000 }, async () => {
    const s0 = rec.rows.length;
    const ref = loadRef(file);
    const xml = readOrkXml(examplePath(file));
    const hdr = xml.match(/<openrocket version="([^"]*)" creator="([^"]*)"/);
    rec.info('provenance', file, 'file header', `format ${hdr && hdr[1]}, creator "${hdr && hdr[2]}"`, 'creator of the saved file (not necessarily the version that produced the stored flight data)');
    const simBlocks = [...xml.matchAll(/<simulation status="[^"]*">([\s\S]*?)<\/simulation>/g)].map((m) => m[1]);

    // ---- engine ensemble (as-stored options, fresh load per rep => fresh wind seed) -----------------------------------
    const eng = ref.simulations.map(() => []);
    const errs = ref.simulations.map(() => null);
    let storedList = null;
    for (let r = 0; r < REPS; r++) {
      const doc = await engine.call('doc.open', { path: examplePath(file) });
      const list = await engine.call('sim.list', { docId: doc.docId });
      if (r === 0) storedList = list.simulations;
      for (let i = 0; i < list.simulations.length; i++) {
        try { const run = await engine.call('sim.run', { docId: doc.docId, simId: list.simulations[i].id, series: false }); eng[i].push(run); } catch (e) { errs[i] = e.message; }
      }
      await engine.call('doc.close', { docId: doc.docId });
    }

    for (let i = 0; i < ref.simulations.length; i++) {
      const rs = ref.simulations[i];
      const item = `${file} / sim[${i}] "${rs.name}"`;
      if (!rs.stored) { rec.flag('B1', item, 'has stored data', false, 'no stored flight data in file'); continue; }
      if (errs[i] || !eng[i].length) { rec.flag('B2', item, 'engine re-simulation succeeded', false, errs[i] || 'no runs'); continue; }

      // B1: raw XML attributes vs the loaded summary exposed by the bridge (XML rounds to 3 decimals)
      const fd = (simBlocks[i].match(/<flightdata([^>]*)>/) || [])[1] || '';
      for (const k of METRICS) {
        const m = fd.match(new RegExp(' ' + XML_ATTR[k] + '="([^"]*)"'));
        if (!m) continue;
        rec.num('B1 loader fidelity', item, k + ' (xml attr vs bridge stored summary)', parseFloat(m[1]), storedList[i].summary[k], k === 'timeToApogee' ? { abs: 0.02, rel: 0, why: 'OpenRocket core recomputes timeToApogee from the stored branch on load (same in the independent reference: A-layer proves engine==reference)' } : { abs: 6e-4, rel: 0, why: 'XML stores 3 decimals' });
      }

      for (const k of METRICS) {
        const st = rs.stored.summary[k];
        const e = eng[i].map((r) => r.summary[k]);
        const rr = (rs && rs.__ens) || null;
        const R = ref.turbulentEnsemble.map((one) => one[i] && one[i].flight && one[i].flight.summary[k]).filter((v) => v != null);
        const em = mean(e), es = sd(e);
        const rm = mean(R), rsd = sd(R);
        const dev = (em - st) / Math.abs(st || 1);
        const z = (em - st) / Math.max(es, 5e-4 + 1e-3 * Math.abs(st) * 0.1);
        // B2: stored vs engine ensemble mean
        const okTol = Math.abs(em - st) <= TOL[k] * Math.abs(st) + 6e-4;
        const okStat = Math.abs(em - st) <= 3 * es + 6e-4;
        rec.rows.push({ layer: 'B', suite: 'stored-regression', group: 'B2 stored vs re-sim', item, metric: `${k}: stored vs engine mean of ${e.length} (sd ${(es / Math.abs(st || 1) * 100).toFixed(2)}%)`, expected: st, actual: em, absErr: Math.abs(em - st), relErr: Math.abs(em - st) / Math.max(Math.abs(st), 1e-12), tol: { rel: TOL[k], sigma: 3 }, pass: okTol || okStat, note: okTol ? `within documented ${(TOL[k] * 100).toFixed(1)}% tolerance${okStat ? ' and within 3 sigma of the wind ensemble' : ''}` : okStat ? 'outside the nominal % tolerance but within 3 sigma of the engine wind ensemble (turbulence realization noise)' : 'FAIL: neither within tolerance nor within 3 sigma' });
        // B3: engine ensemble vs reference ensemble: |diff of means| <= 4 SE (SE from both samples) + 0.05% rounding floor
        const v1 = es ** 2 / e.length, v2 = rsd ** 2 / R.length;
        const se = Math.sqrt(v1 + v2);
        // 4 sigma is the intended false-alarm rate (about 6e-5 per comparison). With only 6-8 samples per ensemble the mean difference follows a
        // Student t distribution, whose tails are far heavier, so the same rate needs a wider bound: Welch-Satterthwaite degrees of freedom and the
        // Cornish-Fisher expansion of the t quantile at z = 4.
        const nu = se > 0 ? (v1 + v2) ** 2 / (v1 ** 2 / Math.max(e.length - 1, 1) + v2 ** 2 / Math.max(R.length - 1, 1)) : 1e6;
        const zc = 4;
        const tq = zc + (zc ** 3 + zc) / (4 * nu) + (5 * zc ** 5 + 16 * zc ** 3 + 3 * zc) / (96 * nu ** 2) + (3 * zc ** 7 + 19 * zc ** 5 + 17 * zc ** 3 - 15 * zc) / (384 * nu ** 3);
        const lim = tq * se + 5e-4 * Math.abs(rm) + 1e-9;
        rec.flag('B3 engine vs oracle', item, `${k}: engine mean ${em.toPrecision(7)} vs reference mean ${rm.toPrecision(7)} (|d|=${Math.abs(em - rm).toExponential(2)} <= ${tq.toFixed(1)}SE+0.05% = ${lim.toExponential(2)})`, Math.abs(em - rm) <= lim, `n=${e.length}/${R.length}`);
        rec.info('B2 detail', item, `${k} rel dev (engine mean - stored)`, (dev * 100).toFixed(3) + '%');
      }

      // B4: version-drift probes: quantities that do not depend on the wind realization.
      const refCalm = rs.calm.flight;
      const dt = rs.options.timeStep;
      const evOf = (flight) => flight.branches[0].events;
      const pick = (evs, t) => evs.filter((e) => e.type === t).map((e) => e.time);
      for (const t of ['IGNITION', 'LIFTOFF', 'LAUNCHROD', 'BURNOUT']) {
        const a = pick(evOf(rs.stored), t)[0], b = pick(evOf(refCalm), t)[0];
        if (a === undefined || b === undefined) continue;
        rec.num('B4 version drift', item, `first ${t} time [s]: stored vs reference re-run`, a, b, { abs: dt, rel: 0, why: 'event times are quantized to the simulation time step; wind realization shifts them by < 1 step' });
      }
      rec.num('B4 version drift', item, 'launchRodVelocity: stored vs reference calm re-run', rs.stored.summary.launchRodVelocity, refCalm.summary.launchRodVelocity, { rel: 5e-3, abs: 6e-4, why: 'wind dependent only through the first 0.1 s' });
      rec.eq('B4 version drift', item, 'event TYPE sequence of stored flight == engine re-run (first run)', rs.stored.branches[0].events.map((e) => e.type).filter((t) => !['TUMBLE'].includes(t)).join(','), eng[i][0].branches[0].events.map((e) => e.type).filter((t) => !['TUMBLE'].includes(t)).join(','), 'same flight scenario (staging, ejection, deployment order); TUMBLE may legitimately differ for marginally stable designs');
    }
    assertNoFailures(rec, s0);
  });
}
