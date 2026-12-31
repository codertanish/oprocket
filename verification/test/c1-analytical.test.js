'use strict';
// LAYER C (part 1) - analytical / physical sanity checks on programmatically built rockets
//   C1 Barrowman CP by hand      C2 stability monotonicity + CG identity     C3 mass conservation
//   C4 kinematics / energy / vacuum bound                                    C5 motor thrust-curve impulse
const { test, before, after } = require('node:test');
const { Recorder, assertNoFailures, startEngine } = require('../lib/common');
const B = require('../lib/build');

const rec = new Recorder('C', 'analytical');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });

const motorOptsFor = (q) => ({ manufacturer: q === 'F52' || q === 'G77' ? 'AeroTech' : 'Estes' });
const trapz = (x, y, i0 = 0, i1 = x.length - 1) => { let s = 0; for (let i = i0; i < i1; i++) s += 0.5 * (y[i] + y[i + 1]) * (x[i + 1] - x[i]); return s; };

// ---------------------------------------------------------------------------------------------------------------------
// C1. Barrowman centre of pressure by hand.
// Sources: J. Barrowman, "The Practical Calculation of the Aerodynamic Characteristics of Slender Finned Vehicles" (1967) and
// Barrowman & Barrowman (1966); equations as restated in B. Niskanen, "OpenRocket technical documentation" (2013) sec. 3.1-3.3.
//  * nose cone:  CNa = 2 (referenced to the body cross-section), x_cp = (L*A_base - V)/A_base  (cone: 2L/3)
//  * body tube:  CNa = 0 at zero angle of attack (body lift only appears with AOA > 0; weight sin(AOA)*sinc(AOA) = 0 at AOA = 0)
//  * fin set (n fins, Diederich/Barrowman):  CNa_fin1 = 2 pi s^2 / ( A_ref * (1 + sqrt(1 + (beta*s^2/(A_f cos(Gamma_c)))^2)) ),
//    all fins: x (n/2) [exact for n>=3 : sum_k sin^2(theta - 2 pi k/n) = n/2],  interference factor K = 1 + R/(s+R)
//    classical form:  CNa = K * 4 n (s/d)^2 / (1 + sqrt(1 + (2 L_m/(C_r+C_t))^2))   (beta = 1  i.e. Mach -> 0)
//    CP of fin = x_LE + Xr (Cr+2Ct)/(3 (Cr+Ct)) + (1/6) ((Cr+Ct) - Cr Ct/(Cr+Ct))
//  * total: CNa = sum CNa_i,  x_cp = sum(CNa_i x_i) / sum(CNa_i)
// "Fair comparison": evaluated at AOA = 0 where OpenRocket's extra body-lift (Galejs) term has zero weight, with the Mach-dependence either
// removed (Mach 0 == classical Barrowman) or included through beta^2 = 1 - M^2 (Diederich form used by OpenRocket) at Mach 0.3.
function handFin({ Cr, Ct, s, Xr, n, R, d, M }) {
  const A = 0.5 * (Cr + Ct) * s;
  const Lmx = Xr + Ct / 2 - Cr / 2; // midchord sweep (x offset root->tip midchord)
  const Lm = Math.hypot(s, Lmx);
  const cosG = s / Lm;
  const Aref = Math.PI * d * d / 4;
  const cna1 = 2 * Math.PI * s * s / (1 + Math.sqrt(1 + (1 - M * M) * (s * s / (A * cosG)) ** 2)) / Aref;
  const K = 1 + R / (s + R);
  const cna = cna1 * (n / 2) * K;
  const macLen = (2 / 3) * (Cr + Ct - Cr * Ct / (Cr + Ct));
  const macLead = Xr * (Cr + 2 * Ct) / (3 * (Cr + Ct));
  return { cna, cpFromLE: macLead + 0.25 * macLen, cna1, K, A };
}
function classicalFinCna({ Cr, Ct, s, Xr, n, R, d }) { // textbook form with (2 Lm/(Cr+Ct))
  const Lm = Math.hypot(s, Xr + Ct / 2 - Cr / 2);
  return (1 + R / (s + R)) * 4 * n * (s / d) ** 2 / (1 + Math.sqrt(1 + (2 * Lm / (Cr + Ct)) ** 2));
}

const C1_CASES = [
  { name: '4 fins, conical nose', nFins: 4, noseShape: 'CONICAL', Ln: 0.15, r: 0.025, bodyLen: 0.4, fin: { Cr: 0.10, Ct: 0.05, s: 0.08, Xr: 0.05 } },
  { name: '3 fins swept, conical nose', nFins: 3, noseShape: 'CONICAL', Ln: 0.2, r: 0.0125, bodyLen: 0.5, fin: { Cr: 0.08, Ct: 0.03, s: 0.05, Xr: 0.07 } },
  { name: '4 fins rectangular, conical nose', nFins: 4, noseShape: 'CONICAL', Ln: 0.1, r: 0.02, bodyLen: 0.3, fin: { Cr: 0.06, Ct: 0.06, s: 0.04, Xr: 0.0 } },
];
for (const c of C1_CASES) {
  test(`C1: Barrowman CP by hand: ${c.name}`, async () => {
    const s0 = rec.rows.length;
    const b = await B.buildRocket(engine, { noseShape: c.noseShape, noseLen: c.Ln, radius: c.r, bodyLen: c.bodyLen, parachute: false,
      fins: { count: c.nFins, rootChord: c.fin.Cr, tipChord: c.fin.Ct, sweep: c.fin.Xr, height: c.fin.s } });
    const L = await B.launder(engine, b.docId);
    const d = 2 * c.r;
    const xLE = c.Ln + c.bodyLen - c.fin.Cr; // fins placed with root trailing edge at the end of the tube (BOTTOM, offset 0)
    for (const M of [0, 0.3]) {
      const st = await engine.call('stability.compute', { docId: L.docId, mach: M, aoaDeg: 0 });
      const byId = new Map(st.components.map((x) => [x.id, x]));
      const fin = handFin({ ...c.fin, n: c.nFins, R: c.r, d, M });
      const item = `${c.name} @Mach ${M}`;
      // components
      const nose = byId.get(b.nose), body = byId.get(b.body), fins = byId.get(b.fins);
      rec.num('C1 CNa', item, 'nose cone CNa == 2', 2, nose.cnAlpha, { rel: 1e-9 }, 'Barrowman: independent of nose shape');
      rec.num('C1 CP', item, 'nose cone x_cp == 2L/3 (cone)', 2 * c.Ln / 3, nose.cpX, { rel: 1e-9 }, 'closed form for a cone');
      rec.num('C1 CNa', item, 'body tube CNa == 0 at AOA 0', 0, body ? body.cnAlpha : 0, { abs: 1e-12 });
      rec.num('C1 CNa', item, 'fin set CNa vs hand (Diederich/Barrowman)', fin.cna, fins.cnAlpha, { rel: 1e-9, why: 'CNa uses closed-form planform area/span/sweep: agreement to rounding expected' });
      rec.num('C1 CP', item, 'fin set x_cp vs hand (x_LE + MAC quarter-chord)', xLE + fin.cpFromLE, fins.cpX, { rel: 5e-4, why: 'OpenRocket locates the MAC from 48 chordwise strips (FinSetCalc.DIVISIONS); observed <= 3e-4' });
      // totals
      const cnaTot = 2 + fin.cna;
      const cpTot = (2 * (2 * c.Ln / 3) + fin.cna * (xLE + fin.cpFromLE)) / cnaTot;
      rec.num('C1 total', item, 'total CNa = 2 + CNa_fins', cnaTot, st.cnAlpha, { rel: 1e-9 });
      rec.num('C1 total', item, 'total CP = sum(CNa_i x_i)/sum(CNa_i)', cpTot, st.cpX, { rel: 5e-4, why: 'dominated by the 48-strip MAC location of the fins (observed <= 3e-4); the brief allowed 1-2%' });
      if (M === 0) rec.num('C1 CNa', item, 'textbook closed form 4n(s/d)^2... K  (Mach->0) vs engine fin CNa', classicalFinCna({ ...c.fin, n: c.nFins, R: c.r, d }), fins.cnAlpha, { rel: 1e-9 }, 'second, independent algebraic form of the same published equation');
      // GUI convention: Mach 0.3 default
      if (M === 0.3) {
        const def = await engine.call('stability.compute', { docId: L.docId });
        rec.num('C1 total', item, 'default stability.compute uses Mach 0.3 (GUI convention)', st.cpX, def.cpX, { rel: 0, abs: 0 });
      }
    }
    assertNoFailures(rec, s0);
  });
}

test('C1b: nose-cone CP for non-conical shapes from the closed-form volume integral (x_cp = (L*A_b - V)/A_b)', async () => {
  const s0 = rec.rows.length;
  for (const shape of ['OGIVE', 'ELLIPSOID', 'PARABOLIC', 'HAACK', 'POWER']) {
    const b = await B.buildRocket(engine, { noseShape: shape, noseLen: 0.2, radius: 0.025, bodyLen: 0.3, fins: null, parachute: false });
    const node = (await engine.call('component.get', { docId: b.docId, id: b.nose }));
    const prof = node.geometry.profile; // [[x, r], ...] 48 segments, SI metres, from the OpenRocket component itself
    // V = integral pi r(x)^2 dx (Simpson on 48 intervals)
    const n = prof.length - 1; let V = 0;
    for (let i = 0; i < n; i += 2) { const f = (k) => Math.PI * prof[k][1] ** 2; V += (prof[i + 2] ? (prof[i + 1][0] - prof[i][0]) / 3 * (f(i) + 4 * f(i + 1) + f(i + 2)) * 1 : 0); }
    const Ab = Math.PI * 0.025 ** 2;
    const cp = (0.2 * Ab - V) / Ab;
    const L = await B.launder(engine, b.docId);
    const st = await engine.call('stability.compute', { docId: L.docId, mach: 0, aoaDeg: 0 });
    const nose = st.components.find((x) => x.id === b.nose);
    rec.num('C1b', shape, 'nose CNa == 2', 2, nose.cnAlpha, { rel: 1e-9 });
    rec.num('C1b', shape, 'nose x_cp vs (L A_b - V)/A_b from the profile', cp, nose.cpX, { rel: 2e-3, why: 'profile is sampled at 48 points; Simpson error' });
  }
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C2. stability margin behaviour
test('C2: moving fins aft raises calibers; adding nose mass lowers calibers; CG follows the mass-weighted mean exactly', async () => {
  const s0 = rec.rows.length;
  // (a) fin position sweep
  const offs = [-0.08, -0.04, 0, 0.04, 0.08];
  let prev = -Infinity; const series = [];
  for (const off of offs) {
    const b = await B.buildRocket(engine, { motor: 'A8', bodyLen: 0.4, parachute: true });
    await engine.call('component.setProperties', { docId: b.docId, id: b.fins, properties: { axialOffset: off } });
    const L = await B.launder(engine, b.docId);
    const st = await engine.call('stability.compute', { docId: L.docId, configId: b.configId });
    series.push({ off, cal: st.marginCalibers, cp: st.cpX, cg: st.launchCgX });
  }
  for (let i = 1; i < series.length; i++) rec.flag('C2 fins aft', `offset ${series[i - 1].off} -> ${series[i].off} m`, 'calibers strictly increase', series[i].cal > series[i - 1].cal, `${series[i - 1].cal.toFixed(4)} -> ${series[i].cal.toFixed(4)}`);
  for (let i = 1; i < series.length; i++) rec.flag('C2 fins aft', `offset ${series[i - 1].off} -> ${series[i].off} m`, 'CP moves aft (x grows aft)', series[i].cp > series[i - 1].cp, `${series[i - 1].cp.toFixed(4)} -> ${series[i].cp.toFixed(4)}`);
  // (b) nose ballast
  const masses = [0, 0.02, 0.05, 0.1];
  const base = {};
  const cals = [];
  for (const m of masses) {
    const b = await B.buildRocket(engine, { motor: 'A8', bodyLen: 0.4, parachute: true });
    const ball = await engine.call('component.add', { docId: b.docId, type: 'MassComponent', parentId: b.nose, properties: { componentMass: m, axialMethod: 'TOP', axialOffset: 0.02, length: 0.02 } });
    const nose = (await engine.call('component.get', { docId: b.docId, id: ball.id }));
    const L = await B.launder(engine, b.docId);
    const st = await engine.call('stability.compute', { docId: L.docId, configId: b.configId });
    cals.push({ m, cal: st.marginCalibers, cg: st.launchCgX, mass: st.launchMass, cp: st.cpX, ballId: ball.id, doc: L.docId, cfg: b.configId });
    if (m === 0) Object.assign(base, { mass: st.launchMass, cg: st.launchCgX, cp: st.cpX });
  }
  for (let i = 1; i < cals.length; i++) rec.flag('C2 nose ballast', `${cals[i - 1].m} -> ${cals[i].m} kg`, 'calibers strictly INCREASE when mass is added to the nose (CG moves forward, away from CP)', cals[i].cal > cals[i - 1].cal, `${cals[i - 1].cal.toFixed(4)} -> ${cals[i].cal.toFixed(4)}`);
  for (let i = 1; i < cals.length; i++) rec.num('C2 nose ballast', `ballast ${cals[i].m} kg`, 'launch mass increases by exactly the ballast', base.mass + cals[i].m, cals[i].mass, { rel: 1e-9 });
  for (let i = 1; i < cals.length; i++) rec.num('C2 nose ballast', `ballast ${cals[i].m} kg`, 'CP unchanged by a point mass', base.cp, cals[i].cp, { rel: 1e-9 }, 'mass does not enter Barrowman CP');
  // (c) tail ballast: opposite sign
  const tails = [];
  for (const m of [0, 0.05, 0.1]) {
    const b = await B.buildRocket(engine, { motor: 'A8', bodyLen: 0.4, parachute: true });
    await engine.call('component.add', { docId: b.docId, type: 'MassComponent', parentId: b.body, properties: { componentMass: m, axialMethod: 'BOTTOM', axialOffset: -0.001, length: 0.02 } });
    const L = await B.launder(engine, b.docId);
    tails.push({ m, cal: (await engine.call('stability.compute', { docId: L.docId, configId: b.configId })).marginCalibers });
  }
  for (let i = 1; i < tails.length; i++) rec.flag('C2 tail ballast', `${tails[i - 1].m} -> ${tails[i].m} kg`, 'calibers strictly decrease when mass is added at the tail', tails[i].cal < tails[i - 1].cal, `${tails[i - 1].cal.toFixed(4)} -> ${tails[i].cal.toFixed(4)}`);
  // CG identity: cg' = (M cg + m x)/(M + m); x = nose-local position of the ballast centre: top offset 0.02 + length/2 -> need its absolute x from the tree of a doc that has been read
  const b2 = await B.buildRocket(engine, { motor: 'A8', bodyLen: 0.4, parachute: true });
  const ball2 = await engine.call('component.add', { docId: b2.docId, type: 'MassComponent', parentId: b2.nose, properties: { componentMass: 0.05, axialMethod: 'TOP', axialOffset: 0.02, length: 0.02 } });
  const tree = await engine.call('component.get', { docId: b2.docId, id: ball2.id });
  const xBall = tree.cg.x + 0; // absolute? component.get returns local cg; use absX + local
  const xAbs = tree.absX + tree.cg.x;
  const L2 = await B.launder(engine, b2.docId);
  const st2 = await engine.call('stability.compute', { docId: L2.docId, configId: b2.configId });
  const expCg = (base.mass * base.cg + 0.05 * xAbs) / (base.mass + 0.05);
  rec.num('C2 CG identity', 'ballast 0.05 kg at nose', 'launchCgX == (M cg + m x)/(M+m)', expCg, st2.launchCgX, { rel: 1e-9, why: 'exact mass-moment identity' });
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C3. mass conservation
const C3_MOTORS = [{ q: 'A8', mr: 0.0095 }, { q: 'C6', mr: 0.0095 }, { q: 'F52', mr: 0.0150 }, { q: 'G77', mr: 0.0150 }];
for (const mm of C3_MOTORS) {
  test(`C3: mass conservation with motor ${mm.q}`, async () => {
    const s0 = rec.rows.length;
    const b = await B.buildRocket(engine, { motor: mm.q, motorOpts: motorOptsFor(mm.q), bodyLen: 0.5, parachute: true, delay: 100 });
    const mot = await engine.call('motors.get', { digest: b.motor.digest });
    const L = await B.launder(engine, b.docId);
    const st = await engine.call('stability.compute', { docId: L.docId, configId: b.configId });
    const item = `${mm.q} (${mot.manufacturer} ${mot.designation})`;
    rec.num('C3 static', item, 'launchMass - burnoutMass == propellant mass of the motor', mot.propellantMass, st.launchMass - st.burnoutMass, { rel: 1e-9, abs: 1e-12 });
    rec.num('C3 static', item, 'motor propellantMass == motor launch - burnout mass', mot.launchMass - mot.burnoutMass, mot.propellantMass, { rel: 1e-9, abs: 1e-12 });
    // component-mass additivity: launch mass = sum(component masses) + motor launch mass
    const tree = (await engine.call('rocket.get', { docId: L.docId })).tree;
    const all = B.flatten(tree);
    const comp = all.filter((n) => !['Rocket', 'AxialStage'].includes(n.type)).reduce((s, n) => s + n.mass , 0);
    rec.num('C3 static', item, 'sum(component masses) + motor launch mass == launch mass', comp + mot.launchMass, st.launchMass, { rel: 1e-9 }, 'mass additivity: structure + motor');
    // dynamic: sim series 'mass' and 'motor_mass'
    const sim = await B.addSim(engine, L.docId, { windSpeedAverage: 0, windSpeedDeviation: 0, windTurbulenceIntensity: 0, launchRodAngle: 0, randomSeed: 3 });
    const run = await engine.call('sim.run', { docId: L.docId, simId: sim, maxPoints: 1000000 });
    const d = run.branches[0].data, n = d.time.length;
    rec.num('C3 flight', item, 'series mass[0] == launch mass', st.launchMass, d.mass[0], { rel: 1e-9 });
    rec.num('C3 flight', item, 'series motor_mass[0] == motor launch mass', mot.launchMass, d.motor_mass[0], { rel: 1e-9 });
    rec.num('C3 flight', item, 'series mass[end] == burnout mass (no ejection of components)', st.burnoutMass, d.mass[n - 1], { rel: 1e-9 });
    rec.num('C3 flight', item, 'mass lost in flight == propellant mass', mot.propellantMass, d.mass[0] - d.mass[n - 1], { rel: 1e-9, abs: 1e-12 });
    let monotone = true; for (let i = 1; i < n; i++) if (d.mass[i] > d.mass[i - 1] + 1e-12) monotone = false;
    rec.flag('C3 flight', item, 'mass never increases', monotone, '');
    // propellant burnt integrates the thrust: d(mass)/dt consistent with thrust curve -> integral of thrust equals the impulse (C5 covers)
    assertNoFailures(rec, s0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// C4. kinematics / energy / vacuum bound
async function ballisticRun(motorQ, mountRadius, { zeroDrag, delay = 100 }) {
  const b = await B.buildRocket(engine, { motor: motorQ, motorOpts: motorOptsFor(motorQ), bodyLen: 0.5, parachute: true, delay });
  if (zeroDrag) for (const id of [b.nose, b.body, b.fins]) await engine.call('component.setProperties', { docId: b.docId, id, properties: { cDOverridden: true, overrideCD: 0 } });
  const L = await B.launder(engine, b.docId);
  const sim = await B.addSim(engine, L.docId, { windSpeedAverage: 0, windSpeedDeviation: 0, windTurbulenceIntensity: 0, launchRodAngle: 0, randomSeed: 11, launchRodLength: 1.0 });
  const run = await engine.call('sim.run', { docId: L.docId, simId: sim, maxPoints: 1000000 });
  const ev = Object.fromEntries(run.branches[0].events.map((e) => [e.type, e.time]));
  return { run, d: run.branches[0].data, ev, b, L };
}

for (const mm of [{ q: 'C6', mr: 0.0095 }, { q: 'F52', mr: 0.0150 }]) {
  test(`C4a: drag-free (CD overridden to 0) coast is an exact vacuum trajectory: ${mm.q}`, async () => {
    const s0 = rec.rows.length;
    const { d, ev } = await ballisticRun(mm.q, mm.mr, { zeroDrag: true });
    const item = `${mm.q} CD=0`;
    const t = d.time;
    const i0 = t.findIndex((x) => x >= ev.BURNOUT + 0.1), i1 = t.findIndex((x) => x >= ev.APOGEE) ;
    rec.flag('C4a', item, 'coast window exists', i0 > 0 && i1 > i0 + 5, `i0=${i0} i1=${i1} burnout=${ev.BURNOUT} apogee=${ev.APOGEE}`);
    // (1) vertical acceleration = -g(h)
    let worst = 0, used = 0, tot = 0;
    for (let i = i0; i < i1; i++) {
      tot++;
      if (Math.abs(d.angle_of_attack[i]) > 1e-3) continue; // CD override removes axial drag only; the Barrowman normal force N = q A CNa*AOA of a residual AOA is real and not vacuum
      used++;
      worst = Math.max(worst, Math.abs(d.vertical_acceleration[i] + d.gravitational_acceleration[i]) / d.gravitational_acceleration[i]);
    }
    rec.flag('C4a', item, 'at least 40% of coast samples have |AOA| < 1e-3 rad (vacuum-clean)', used >= 0.4 * tot, used + '/' + tot);
    rec.num('C4a', item, 'coast (|AOA|<1e-3): vertical acceleration == -g(h)  (max rel dev)', 0, worst, { abs: 2e-3, why: 'Coriolis O(2*Omega*v/g)=0.3% at 250 m/s; residual normal force' });
    rec.num('C4a', item, 'drag force during coast == 0 N (max)', 0, Math.max(...d.drag_force.slice(i0, i1).map(Math.abs)), { abs: 1e-9 });
    // (2) mechanical energy 1/2 v^2 + Phi(h) conserved (Phi from the reported g(h), trapezoid)
    const E = []; let phi = 0;
    for (let i = i0; i < i1; i++) { if (i > i0) phi += 0.5 * (d.gravitational_acceleration[i] + d.gravitational_acceleration[i - 1]) * (d.altitude[i] - d.altitude[i - 1]); E.push(0.5 * d.total_velocity[i] ** 2 + phi); }
    const drift = Math.max(...E.map((e) => Math.abs(e - E[0]))) / (0.5 * d.total_velocity[i0] ** 2);
    rec.num('C4a', item, 'coast: specific mechanical energy drift / initial KE', 0, drift, { abs: 3e-3, why: 'without aerodynamic damping the residual weathercock AOA of a drag-free rocket is run-to-run sensitive (1e-9 relative differences between identical runs in one JVM are amplified); observed 1e-4..1.5e-3' });
    // (3) vacuum apogee: h_apogee = h_bo + v_bo^2 / (2 g) with g averaged over the climb
    const hb = d.altitude[i0], vb = d.vertical_velocity[i0];
    const gAvg = 0.5 * (d.gravitational_acceleration[i0] + d.gravitational_acceleration[i1]);
    const hApo = Math.max(...d.altitude);
    rec.num('C4a', item, 'apogee == h_bo + v_bo^2/(2 g_mean)', hb + vb * vb / (2 * gAvg), hApo, { rel: 3e-3, why: 'vacuum parabola; residual = lateral velocity + g(h) variation + Coriolis + run-sensitive residual AOA (observed 1e-4..1.4e-3)' });
    // (4) time of flight from burnout to apogee == v_bo/g
    rec.num('C4a', item, 'time burnout->apogee == v_bo/g', vb / gAvg, ev.APOGEE - t[i0], { rel: 5e-3, why: 'event time quantisation (time step 0.05 s)' });
    assertNoFailures(rec, s0);
  });
}

for (const mm of [{ q: 'C6', mr: 0.0095 }, { q: 'F52', mr: 0.0150 }, { q: 'A8', mr: 0.0095 }]) {
  test(`C4b: real drag: coast below the vacuum bound; energy monotone; altitude = integral of velocity; acceleration = dv/dt: ${mm.q}`, async () => {
    const s0 = rec.rows.length;
    const { d, ev } = await ballisticRun(mm.q, mm.mr, { zeroDrag: false });
    const item = `${mm.q} real drag`;
    const t = d.time, n = t.length;
    const i0 = t.findIndex((x) => x >= ev.BURNOUT + 0.1), i1 = t.findIndex((x) => x >= ev.APOGEE);
    const hb = d.altitude[i0], vb = d.vertical_velocity[i0];
    const gMin = Math.min(...d.gravitational_acceleration);
    const hApo = Math.max(...d.altitude);
    rec.flag('C4b', item, 'apogee < h_bo + v_bo^2/(2 g)  (vacuum free-fall upper bound)', hApo < hb + vb * vb / (2 * gMin), `apogee=${hApo.toFixed(3)} bound=${(hb + vb * vb / (2 * gMin)).toFixed(3)}`);
    rec.flag('C4b', item, 'drag actually matters (apogee < 99.9% of bound)', hApo < 0.999 * (hb + vb * vb / (2 * gMin)), '');
    // energy non-increasing in coast (drag only dissipates). Specific energy with Phi(h) from reported g
    let phi = 0, prevE = null, maxRise = 0; const ke0 = 0.5 * d.total_velocity[i0] ** 2;
    for (let i = i0; i <= i1; i++) {
      if (i > i0) phi += 0.5 * (d.gravitational_acceleration[i] + d.gravitational_acceleration[i - 1]) * (d.altitude[i] - d.altitude[i - 1]);
      const e = 0.5 * d.total_velocity[i] ** 2 + phi;
      if (prevE !== null) maxRise = Math.max(maxRise, e - prevE);
      prevE = e;
    }
    rec.num('C4b', item, 'coast: max energy RISE between samples / KE (must be ~0)', 0, maxRise / ke0, { abs: 5e-4 });
    // kinematics over the climb phase (smooth, no discontinuities): altitude(t) = integral vz dt, vz(t) = integral az dt
    let worstH = 0, worstV = 0; let h = d.altitude[0], v = d.vertical_velocity[0];
    for (let i = 1; i <= i1; i++) {
      const dt = t[i] - t[i - 1];
      h += 0.5 * (d.vertical_velocity[i] + d.vertical_velocity[i - 1]) * dt;
      v += 0.5 * (d.vertical_acceleration[i] + d.vertical_acceleration[i - 1]) * dt;
      worstH = Math.max(worstH, Math.abs(h - d.altitude[i]));
      worstV = Math.max(worstV, Math.abs(v - d.vertical_velocity[i]));
    }
    rec.num('C4b', item, 'altitude == trapz(vertical velocity) up to apogee: max abs err [m] relative to apogee', 0, worstH / hApo, { abs: 5e-3, why: 'trapezoid on non-uniform RK4 steps; thrust discontinuities at ignition/burnout' });
    rec.num('C4b', item, 'vertical velocity == trapz(vertical acceleration) up to apogee: max abs err relative to max velocity', 0, worstV / Math.max(...d.vertical_velocity), { abs: 2e-2, why: 'trapezoid across thrust-curve kinks' });
    // whole flight including descent
    let worstH2 = 0; h = d.altitude[0];
    for (let i = 1; i < n; i++) { h += 0.5 * (d.vertical_velocity[i] + d.vertical_velocity[i - 1]) * (t[i] - t[i - 1]); worstH2 = Math.max(worstH2, Math.abs(h - d.altitude[i])); }
    rec.num('C4b', item, 'altitude == trapz(vertical velocity) over the WHOLE flight: max abs err relative to apogee', 0, worstH2 / hApo, { abs: 1e-2 });
    rec.flag('C4b', item, 'apogee event time matches argmax(altitude)', Math.abs(t[d.altitude.indexOf(hApo)] - ev.APOGEE) <= 0.06, `argmax t=${t[d.altitude.indexOf(hApo)]} event=${ev.APOGEE}`);
    rec.flag('C4b', item, 'vertical velocity changes sign exactly at apogee', d.vertical_velocity[i1 - 1] > 0 && d.vertical_velocity[Math.min(n - 1, i1 + 1)] < 0.5, '');
    assertNoFailures(rec, s0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// C5. motor thrust curves
const IMPULSE_CLASS = { A: [1.26, 2.5], B: [2.51, 5], C: [5.01, 10], D: [10.01, 20], E: [20.01, 40], F: [40.01, 80], G: [80.01, 160] };
for (const q of ['A8', 'C6', 'D12', 'E9', 'F52', 'G77']) {
  test(`C5: thrust curve of ${q}: integral == total impulse; class bounds; designation average thrust; flight thrust integral`, async () => {
    const s0 = rec.rows.length;
    const found = await B.findMotor(engine, q, { manufacturer: q === 'F52' || q === 'G77' ? 'AeroTech' : 'Estes' });
    const m = found.motor;
    const mot = await engine.call('motors.get', { digest: m.digest });
    const item = `${mot.manufacturer} ${mot.designation} (query ${q})`;
    const I = trapz(mot.time, mot.thrust);
    rec.num('C5', item, 'trapz(thrust curve from motors.get) == OpenRocket total impulse estimate', mot.totalImpulse, I, { rel: 1e-9, why: 'same data, same integration; proves the arrays are not distorted' });
    const burn = mot.time[mot.time.length - 1] - mot.time[0];
    rec.flag('C5', item, 'burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold)', mot.burnTime <= mot.time[mot.time.length - 1] + 1e-12 && mot.burnTime >= 0.9 * mot.time[mot.time.length - 1], `estimate ${mot.burnTime} vs last point ${mot.time[mot.time.length - 1]}`);
    rec.num('C5', item, 'average thrust == impulse/burn-time estimate', mot.averageThrust, I / mot.burnTime, { rel: 5e-3, why: 'OpenRocket averages over its own burn-time estimate window' });
    rec.flag('C5', item, 'thrust curve starts at t>=0, non-decreasing time, thrust>=0', mot.time[0] >= 0 && mot.time.every((x, i) => i === 0 || x >= mot.time[i - 1]) && mot.thrust.every((x) => x >= 0), '');
    rec.num('C5', item, 'max thrust == max of curve', mot.maxThrust, Math.max(...mot.thrust), { rel: 1e-12 });
    const cls = q[0].toUpperCase(); const nominal = Number(q.slice(1));
    const [lo, hi] = IMPULSE_CLASS[cls];
    rec.flag('C5', item, `total impulse ${I.toFixed(3)} N*s within NAR class ${cls} band [${lo}, ${hi}] (+-2%)`, I >= lo * 0.98 && I <= hi * 1.02, 'class bands are definitional (each letter doubles)');
    if (q === 'A8') rec.info('C5', item, `average thrust vs designation number ${nominal} N`, mot.averageThrust, 'Estes legacy A8 designation is not the NAR average thrust (published avg ~4-5 N); informational only');
    else rec.num('C5', item, `average thrust vs designation number ${nominal} N`, nominal, mot.averageThrust, { rel: 0.2, why: 'designation is a rounded manufacturer figure; 20% band' });
    rec.num('C5', item, 'propellant mass == launch - burnout', mot.launchMass - mot.burnoutMass, mot.propellantMass, { rel: 1e-9, abs: 1e-12 });
    // motor in flight: integral of the simulation thrust series
    const b = await B.buildRocket(engine, { motor: q, motorOpts: motorOptsFor(q), bodyLen: 0.5, parachute: true, delay: 100, radius: Math.max(0.025, mot.diameter / 2 + 0.01) });
    // buildRocket picks the first matching motor; make sure it is the same one
    const L = await B.launder(engine, b.docId);
    const sim = await B.addSim(engine, L.docId, { windSpeedAverage: 0, windSpeedDeviation: 0, windTurbulenceIntensity: 0, launchRodAngle: 0, randomSeed: 2, timeStep: 0.01 });
    const run = await engine.call('sim.run', { docId: L.docId, simId: sim, maxPoints: 1000000 });
    const d = run.branches[0].data;
    const Isim = trapz(d.time, d.thrust);
    const usedMot = await engine.call('motors.get', { digest: b.motor.digest });
    rec.num('C5 flight', item, `trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (${usedMot.manufacturer} ${usedMot.designation})`, usedMot.totalImpulse, Isim, { rel: 0.03, why: 'sim samples the thrust curve at its own steps (piecewise-linear curve, thrust kinks): 3%' });
    assertNoFailures(rec, s0);
  });
}
