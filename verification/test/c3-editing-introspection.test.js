'use strict';
// LAYER C (part 3): C8 edit isolation, C9 read-every-property / set-to-own-value no-op, and the read-only invariance of introspection (bug #1).
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const { exampleFiles, examplePath, Recorder, assertNoFailures, startEngine } = require('../lib/common');
const { readOrkXml } = require('../lib/zip');
const B = require('../lib/build');
const { snapshot, diff, same, BUG1_PROPS, flatten } = require('../lib/snap');

const rec = new Recorder('C', 'editing-introspection');
let engine;
before(async () => { engine = await startEngine(); });
after(async () => { rec.flush(); if (engine) await engine.stop(); });
const CALM = { windTurbulenceIntensity: 0, randomSeed: 12345 };

// ---------------------------------------------------------------------------------------------------------------------
// R: introspection must be read-only (BUG #1)
test('R1: reading properties twice returns identical values (reads must not mutate the design)', async () => {
  const s0 = rec.rows.length;
  const doc = await engine.call('doc.open', { path: examplePath('A simple model rocket.ork') });
  const a = await engine.call('rocket.get', { docId: doc.docId });
  const b = await engine.call('rocket.get', { docId: doc.docId });
  const d = diff(snapshot(a.tree, { exclude: new Set() }), snapshot(b.tree, { exclude: new Set() }));
  rec.flag('R1 read-only', 'A simple model rocket', 'rocket.get ; rocket.get -> identical property values', d.length === 0,
    d.slice(0, 6).map((x) => `${x.type}.${x.prop}: ${x.before} -> ${x.after}`).join('; '),
    'BUG #1: Props.describe() invokes AxialStage.getRelativeToStage(), which is `return --this.stageNumber` in OpenRocket 24.12 (side effect on every read). Add "relativeToStage" to Props.SKIP (and never call getters blindly).');
  assertNoFailures(rec, s0);
});

test('R2: one rocket.get must not change simulation results (all examples, calm + fixed seed)', async () => {
  const s0 = rec.rows.length;
  for (const f of exampleFiles()) {
    const clean = await engine.call('doc.open', { path: examplePath(f) });
    const dirty = await engine.call('doc.open', { path: examplePath(f) });
    await engine.call('rocket.get', { docId: dirty.docId });
    const lc = (await engine.call('sim.list', { docId: clean.docId })).simulations, ld = (await engine.call('sim.list', { docId: dirty.docId })).simulations;
    const idx = [0, Math.min(1, lc.length - 1)].filter((v, i, a) => a.indexOf(v) === i);
    for (const i of idx) {
      await engine.call('sim.setOptions', { docId: clean.docId, simId: lc[i].id, options: CALM });
      await engine.call('sim.setOptions', { docId: dirty.docId, simId: ld[i].id, options: CALM });
      const rc = await engine.call('sim.run', { docId: clean.docId, simId: lc[i].id, series: false }).catch((e) => ({ err: e.message }));
      const rd = await engine.call('sim.run', { docId: dirty.docId, simId: ld[i].id, series: false }).catch((e) => ({ err: e.message }));
      const ok = !rc.err && !rd.err && rc.summary.maxAltitude === rd.summary.maxAltitude && rc.summary.flightTime === rd.summary.flightTime && rc.branches.length === rd.branches.length && rc.branches[0].points === rd.branches[0].points;
      rec.flag('R2 sim invariance', `${f} sim${i}`, 'results identical with/without a preceding rocket.get', ok, ok ? '' : `apogee ${rc.summary && rc.summary.maxAltitude} -> ${rd.summary && rd.summary.maxAltitude}; branches ${rc.branches && rc.branches.length} -> ${rd.branches && rd.branches.length}; flightTime ${rc.summary && rc.summary.flightTime} -> ${rd.summary && rd.summary.flightTime}`, 'BUG #1 (stageNumber decremented by reads)');
    }
    await engine.call('doc.close', { docId: clean.docId }); await engine.call('doc.close', { docId: dirty.docId });
  }
  assertNoFailures(rec, s0);
});

test('R3: a rocket built with doc.new + component.add has non-zero mass in rocket.get().summary', async () => {
  const s0 = rec.rows.length;
  const d = await engine.call('doc.new');
  const rk = await engine.call('rocket.get', { docId: d.docId });
  const stage = rk.tree.children[0].id;
  await engine.call('component.add', { docId: d.docId, type: 'NoseCone', parentId: stage, properties: { length: 0.2 } });
  await engine.call('component.add', { docId: d.docId, type: 'BodyTube', parentId: stage, properties: { length: 0.4 } });
  let last;
  for (let i = 0; i < 3; i++) last = await engine.call('rocket.get', { docId: d.docId });
  rec.flag('R3 new design', 'doc.new + nose + tube', 'summary.launchMass > 0 after a few rocket.get calls (as the UI does)', last.summary.launchMass > 0, `launchMass=${last.summary.launchMass} structureMass=${last.summary.structureMass} stageNumber/stageActive=${JSON.stringify(last.tree.children[0].properties.filter((p) => /stage/i.test(p.name)).map((p) => p.name + '=' + p.value))}`, 'BUG #1: stage becomes inactive (stageActive=false) => zero mass, motors/sims ignored');
  assertNoFailures(rec, s0);
});

test('R4: doc.save after rocket.get writes the same design as doc.save before it (no corruption of the file)', async () => {
  const s0 = rec.rows.length;
  for (const f of ['Two stage high power rocket.ork', 'Three stage low power rocket.ork', 'A simple model rocket.ork']) {
    const d1 = await engine.call('doc.open', { path: examplePath(f) });
    const p1 = B.tmpOrk('clean'); await engine.call('doc.save', { docId: d1.docId, path: p1 });
    const d2 = await engine.call('doc.open', { path: examplePath(f) });
    await engine.call('rocket.get', { docId: d2.docId });
    const p2 = B.tmpOrk('dirty'); await engine.call('doc.save', { docId: d2.docId, path: p2 });
    const norm = (p) => readOrkXml(p).replace(/<flightdata[\s\S]*?<\/flightdata>/g, '').replace(/<(id|configid)>[^<]*<\/\1>/g, '').replace(/ configid="[^"]*"/g, '');
    const a = norm(p1), b = norm(p2);
    const cnt = (x, t) => (x.match(new RegExp('<' + t, 'g')) || []).length;
    rec.flag('R4 file integrity', f, 'saved XML (ids/flightdata stripped) identical with and without a preceding rocket.get', a === b, `<stage number> lines differ: ${(a.match(/<stage number="[^"]*"/g) || []).join(',')} vs ${(b.match(/<stage number="[^"]*"/g) || []).join(',')}; separationconfiguration blocks ${cnt(a, 'separationconfiguration')} vs ${cnt(b, 'separationconfiguration')}`, 'BUG #1 corrupts the saved .ork (stage numbers shifted, staging/separation configuration lost)');
  }
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C9: every property of every component of every example can be read; setting it to its own value is a no-op
test('C9: read every property of every component of every example; kind/value/enum consistency', async () => {
  const s0 = rec.rows.length;
  let comps = 0, props = 0;
  const byKind = {};
  for (const f of exampleFiles()) {
    const d = await engine.call('doc.open', { path: examplePath(f) });
    const rk = await engine.call('rocket.get', { docId: d.docId });
    for (const { node: n } of flatten(rk.tree)) {
      comps++;
      const names = new Set();
      for (const p of n.properties) {
        props++; byKind[p.kind] = (byKind[p.kind] || 0) + 1;
        let ok = !names.has(p.name) && Object.prototype.hasOwnProperty.call(p, 'value'); names.add(p.name); // every property carries a value key (null, never omitted)
        if (p.kind === 'number') ok = ok && (p.value == null || typeof p.value === 'number');
        else if (p.kind === 'int') ok = ok && Number.isInteger(p.value);
        else if (p.kind === 'boolean') ok = ok && typeof p.value === 'boolean';
        else if (p.kind === 'string') ok = ok && typeof p.value === 'string';
        else if (p.kind === 'enum') ok = ok && Array.isArray(p.options) && (p.value === null || p.options.includes(p.value)); // null enum (lineStyle/presetType unset) is emitted as null; a custom current value (e.g. a material not in the database) must be selectable
        else ok = false;
        ok = ok && typeof p.readOnly === 'boolean' && typeof p.label === 'string';
        if (!ok) rec.flag('C9 read', `${f} / ${n.type} "${n.name}"`, `property ${p.name} (${p.kind}) well-formed`, false, JSON.stringify(p).slice(0, 200));
      }
    }
    await engine.call('doc.close', { docId: d.docId });
  }
  rec.info('C9 read', 'all examples', 'components read / property values read', `${comps} components, ${props} properties (${JSON.stringify(byKind)})`);
  rec.flag('C9 read', 'all examples', 'every property of every component readable and well-formed', rec.rows.slice(s0).every((r) => r.pass !== false), '');
  assertNoFailures(rec, s0);
});

test('C9b: setting every settable property of every component to its own current value is a no-op', async () => {
  const s0 = rec.rows.length;
  let comps = 0, settable = 0, errors = 0, autoFlips = 0;
  for (const f of exampleFiles()) {
    const d = await engine.call('doc.open', { path: examplePath(f) });
    const base = await engine.call('rocket.get', { docId: d.docId });
    const nodes = flatten(base.tree).map((x) => x.node);
    for (const n of nodes) {
      comps++;
      const cur = await engine.call('component.get', { docId: d.docId, id: n.id });
      const set = {};
      for (const p of cur.properties) if (!p.readOnly && !BUG1_PROPS.has(p.name) && p.value !== null) set[p.name] = p.value;
      settable += Object.keys(set).length;
      const before = snapshot((await engine.call('rocket.get', { docId: d.docId })).tree);
      let after, err = null;
      try { after = snapshot((await engine.call('component.setProperties', { docId: d.docId, id: n.id, properties: set })).tree); } catch (e) { err = e.message; }
      if (err) {
        errors++;
        // bisect to find the property that is rejected
        const bad = [];
        for (const [k, v] of Object.entries(set)) { try { await engine.call('component.setProperties', { docId: d.docId, id: n.id, properties: { [k]: v } }); } catch (e) { bad.push(`${k}=${JSON.stringify(v)} -> ${e.message.slice(0, 80)}`); } }
        rec.flag('C9b no-op', `${f} / ${n.type} "${n.name}"`, 'setProperties(all current values) accepted', false, bad.join(' | ') || err);
        continue;
      }
      let dd = diff(before, after);
      // documented OpenRocket semantics: writing an explicit radius/size switches the matching "...Automatic" flag off.
      const flips = dd.filter((x) => (x.prop.endsWith('Automatic') || x.prop === 'filled') && x.before === true && x.after === false); // 'filled' is switched off by any explicit thickness write (OpenRocket setThickness semantics)
      autoFlips += flips.length;
      if (flips.length) rec.flag('C9b no-op', `${f} / ${n.type} "${n.name}"`, 'writing the current value must not switch *Automatic / filled flags off (engine skips values equal to the current one)', false, flips.map((x) => x.prop).join(','), 'engine fix: no-op writes are skipped. A failure here means a regression of that fix');
      if (false) rec.info('C9b no-op', `${f} / ${n.type} "${n.name}"`, 'writing the current value of an automatic dimension / thickness turns the *Automatic / filled flag OFF', flips.map((x) => x.prop).join(','), 'OpenRocket semantics (setter of an explicit value disables auto); clients should not write unchanged fields');
      dd = dd.filter((x) => !flips.includes(x));
      // flipping Automatic off also freezes values that were derived from neighbours; only report real differences of non-derived props
      const real = dd.filter((x) => x.kind === 'structure' || !x.readOnly);
      rec.flag('C9b no-op', `${f} / ${n.type} "${n.name}"`, `set all ${Object.keys(set).length} current values -> no property changes`, real.length === 0, real.slice(0, 5).map((x) => `${x.name}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
      // restore for the next component if automatic flags were flipped
      for (const x of flips) { try { await engine.call('component.setProperties', { docId: d.docId, id: n.id, properties: { [x.prop]: true } }); } catch { /* ignore */ } }
    }
    await engine.call('doc.close', { docId: d.docId });
  }
  rec.info('C9b no-op', 'all examples', 'totals', `${comps} components, ${settable} settable properties written back, ${errors} components rejected, ${autoFlips} automatic flags flipped off`);
  assertNoFailures(rec, s0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C8: edit isolation on a kitchen-sink rocket
async function kitchenSink() {
  const d = await engine.call('doc.new');
  const docId = d.docId;
  const stage = (await engine.call('rocket.get', { docId })).tree.children[0].id;
  const add = async (type, parentId, properties) => (await engine.call('component.add', { docId, type, parentId, properties })).id;
  const ids = {};
  ids.nose = await add('NoseCone', stage, { length: 0.15, aftRadius: 0.025, shapeType: 'OGIVE' });
  ids.body1 = await add('BodyTube', stage, { outerRadiusAutomatic: false, length: 0.3, outerRadius: 0.025 }); // pinned explicitly: a write equal to the current automatic value is (correctly) a no-op and would leave the tube automatic
  ids.trans = await add('Transition', stage, { foreRadiusAutomatic: false, aftRadiusAutomatic: false, length: 0.05, foreRadius: 0.025, aftRadius: 0.0185 });
  ids.body2 = await add('BodyTube', stage, { outerRadiusAutomatic: false, length: 0.25, outerRadius: 0.0185 });
  ids.fins = await add('TrapezoidFinSet', ids.body2, { finCount: 4, rootChord: 0.1, tipChord: 0.05, sweep: 0.04, height: 0.06 });
  ids.ellip = await add('EllipticalFinSet', ids.body1, { finCount: 3, length: 0.06, height: 0.04, axialMethod: 'TOP', axialOffset: 0.05 });
  ids.lug = await add('LaunchLug', ids.body1, { length: 0.03, axialMethod: 'TOP', axialOffset: 0.1 });
  ids.rail = await add('RailButton', ids.body1, { axialMethod: 'TOP', axialOffset: 0.15 });
  ids.inner = await add('InnerTube', ids.body2, { outerRadius: 0.0095, length: 0.07, axialMethod: 'BOTTOM' });
  ids.ring = await add('CenteringRing', ids.body2, { axialMethod: 'BOTTOM', axialOffset: 0.0, outerRadius: 0.0175, innerRadius: 0.0095, length: 0.004 });
  ids.block = await add('EngineBlock', ids.body2, { axialMethod: 'BOTTOM', axialOffset: 0.07, outerRadius: 0.0095, innerRadius: 0.0085 });
  ids.bulk = await add('Bulkhead', ids.body1, { axialMethod: 'TOP', axialOffset: 0.2, outerRadius: 0.0235, length: 0.003 });
  ids.coupler = await add('TubeCoupler', ids.body1, { axialMethod: 'BOTTOM', axialOffset: 0.0, outerRadius: 0.0235, length: 0.05 });
  ids.mass = await add('MassComponent', ids.body1, { componentMass: 0.03, length: 0.03, axialMethod: 'TOP', axialOffset: 0.02 });
  ids.chute = await add('Parachute', ids.body1, { axialMethod: 'TOP', axialOffset: 0.08 });
  ids.cord = await add('ShockCord', ids.body1, { axialMethod: 'TOP', axialOffset: 0.12 });
  ids.streamer = await add('Streamer', ids.body2, { axialMethod: 'TOP', axialOffset: 0.02 });
  return { docId, ids };
}

const noShift = (x) => !(x.prop === '(parent/order)' && String(x.before).split('#')[0] === String(x.after).split('#')[0]); // index shift of remaining siblings after a sibling is removed/moved is expected
function proposeValue(p) {
  if (p.kind === 'number') return p.value === 0 ? 0.002 : p.value * 1.1;
  if (p.kind === 'int') return p.value + 1;
  if (p.kind === 'boolean') return !p.value;
  if (p.kind === 'string') return p.value + 'x';
  if (p.kind === 'enum') { const o = p.options.filter((x) => x !== p.value); return o.length ? o[0] : null; }
  return null;
}

test('C8: setting ONE property changes only that property (+ documented dependents) across 17 component types', async () => {
  const s0 = rec.rows.length;
  const { docId, ids } = await kitchenSink();
  const coupling = new Map(); // "Type.prop" -> Set(of changed settable props in same component)
  const cross = [];            // other-component settable changes
  const derivedOnly = { n: 0 };
  let tested = 0, rejected = 0, clamped = 0, notApplied = [];
  let cur = (await engine.call('rocket.get', { docId })).tree;
  const idList = Object.values(ids);
  for (const id of idList) {
    const node = flatten(cur).map((x) => x.node).find((n) => n.id === id);
    for (const p of node.properties) {
      if (p.readOnly || BUG1_PROPS.has(p.name)) continue;
      const nv = proposeValue(p);
      if (nv === null || nv === undefined) continue;
      const before = snapshot(cur);
      let res;
      try { res = await engine.call('component.setProperties', { docId, id, properties: { [p.name]: nv } }); } catch (e) { rejected++; continue; }
      tested++;
      const afterNode = flatten(res.tree).map((x) => x.node).find((n) => n.id === id);
      const got = afterNode.properties.find((q) => q.name === p.name).value;
      if (!same(got, nv, 1e-9)) { clamped++; notApplied.push(`${node.type}.${p.name}: asked ${nv} got ${got}`); }
      const after = snapshot(res.tree);
      const dd = diff(before, after, 1e-9).filter((x) => !(x.id === id && x.prop === p.name));
      for (const x of dd) {
        if (x.kind === 'structure') { cross.push({ target: `${node.type}.${p.name}`, ...x, why: 'structure changed' }); continue; }
        if (x.readOnly) { derivedOnly.n++; continue; } // derived (read-only) quantity of this or another component
        if (x.id === id) { const k = `${node.type}.${p.name}`; if (!coupling.has(k)) coupling.set(k, new Set()); coupling.get(k).add(x.prop); continue; }
        // other component, settable property
        const beforeComp = before.get(x.id);
        const autoOf = (pr) => (['foreRadius', 'aftRadius', 'baseRadius', 'outerRadius', 'innerRadius', 'radius', 'length'].includes(pr) && beforeComp.props[pr + 'Automatic'] === true) || (pr === 'thickness' && (beforeComp.props.innerRadiusAutomatic === true || beforeComp.props.outerRadiusAutomatic === true));
        if (autoOf(x.prop)) { derivedOnly.n++; continue; }
        cross.push({ target: `${node.type}.${p.name}`, id: x.id, type: x.type, name: x.name, prop: x.prop, before: x.before, after: x.after });
      }
      // revert to keep each trial independent
      try { cur = (await engine.call('component.setProperties', { docId, id, properties: { [p.name]: p.value } })).tree; } catch { cur = res.tree; }
      const rb = diff(before, snapshot(cur), 1e-9).filter((x) => x.kind === 'structure' || !x.readOnly);
      if (rb.length) notApplied.push(`${rb.every((x) => x.id === id) ? 'SELF-revert' : 'revert'} of ${node.type}.${p.name} left residue: ${rb.slice(0, 3).map((x) => x.name + '.' + x.prop + ' ' + x.before + '->' + x.after).join(', ')}`);
    }
  }
  rec.info('C8 isolation', 'kitchen sink (17 components)', 'trials', `${tested} single-property edits accepted, ${rejected} rejected by OpenRocket (invalid values), ${clamped} read back different from the request (clamped/normalised)`);
  for (const [k, v] of [...coupling].sort()) rec.info('C8 coupling (same component)', k, 'also changes settable properties', [...v].join(', '), 'documented dependent');
  rec.flag('C8 isolation', 'kitchen sink', 'no settable property of ANOTHER component (unless its automatic flag is on) changes when one property is edited', cross.length === 0, cross.slice(0, 8).map((x) => `${x.target} => ${x.type}.${x.prop}: ${x.before} -> ${x.after}`).join('; '));
  // coupling allow-list: pairs that follow from OpenRocket's own setter semantics
  const ALLOWED = (target, changed) => {
    const prop = target.split('.')[1];
    if (/Automatic$/.test(changed) || /Automatic$/.test(prop)) return true;                                   // explicit radius disables automatic mode (and vice-versa)
    if (changed === 'axialOffset' || changed === 'axialMethod' || changed === 'axialFront') return /^axial|^position/.test(prop); // positioning triple is one concept
    if (changed === 'massOverridden' || changed === 'overrideMass') return /mass/i.test(prop);
    if (changed === 'cGOverridden' || changed === 'overrideCGX') return /^cg|^cGO|CGX/i.test(prop);
    if (changed === 'cDOverridden' || changed === 'overrideCD') return /^cd|CD$/i.test(prop);
    const geo = new Set(['thickness', 'innerRadius', 'outerRadius', 'filled', 'radius', 'aftRadius', 'foreRadius', 'baseRadius', 'length', 'shoulderRadius', 'aftShoulderRadius', 'foreShoulderRadius', 'sweep', 'sweepAngle', 'tipChord', 'rootChord', 'height', 'tabHeight', 'tabLength', 'tabOffset', 'clusterScale', 'clusterScaleAbsolute', 'radialPosition', 'radialDirection', 'angleOffset', 'angleMethod', 'radiusOffset', 'radiusMethod', 'baseRotation', 'finCount', 'instanceCount', 'instanceSeparation', 'cantAngle', 'overrideSubcomponentsEnabled', 'material', 'tabOffsetMethod', 'flipped', 'shapeType', 'shapeParameter', 'shoulderLength', 'shoulderRadius', 'shoulderThickness', 'shoulderCapped', 'aftShoulderLength', 'aftShoulderRadius', 'aftShoulderThickness', 'aftShoulderCapped', 'cD', 'cDAutomatic', 'area', 'diameter', 'aspectRatio', 'stripLength', 'stripWidth', 'density', 'componentMass']);
    return geo.has(prop) && geo.has(changed);                                    // coupled geometry
  };
  const unexpected = [];
  for (const [k, v] of coupling) for (const c of v) if (!ALLOWED(k, c)) unexpected.push(`${k} -> ${c}`);
  rec.flag('C8 isolation', 'kitchen sink', 'same-component coupling limited to documented dependents (auto flags, positioning triple, override flags, coupled geometry)', unexpected.length === 0, unexpected.join('; '));
  if (notApplied.length) rec.info('C8 isolation', 'kitchen sink', 'requested value not read back / revert residue', notApplied.slice(0, 20).join(' | '), 'informational: OpenRocket clamps or normalises (e.g. thickness<=radius, nose cone shape parameter)');
  rec.flag('C8 isolation', 'kitchen sink', 'every reverted edit leaves the design exactly as before (no residue)', !notApplied.some((x) => x.startsWith('revert')), notApplied.filter((x) => x.startsWith('revert')).slice(0, 5).join(' | '));
  rec.info('C8 isolation', 'kitchen sink', 'same-component revert residue (re-writing one field does not restore its coupled dependents)', String(notApplied.filter((x) => x.startsWith('SELF-revert')).length) + ' cases', notApplied.filter((x) => x.startsWith('SELF-revert')).slice(0, 6).join(' | ') + ' -- OpenRocket semantics: e.g. changing axialMethod re-derives axialOffset; clients must undo with a full snapshot');
  rec.flag('C8 isolation', 'kitchen sink', 'a meaningful number of edits was exercised (>= 150)', tested >= 150, String(tested));
  assertNoFailures(rec, s0);
});

test('C8b: component.move / remove / add keep every OTHER component unchanged', async () => {
  const s0 = rec.rows.length;
  const { docId, ids } = await kitchenSink();
  const t0 = (await engine.call('rocket.get', { docId })).tree;
  const snap0 = snapshot(t0);
  // remove a leaf, compare the rest
  const r = await engine.call('component.remove', { docId, id: ids.mass });
  const d1 = diff(snap0, snapshot(r.tree)).filter((x) => !(x.id === ids.mass) && noShift(x));
  rec.flag('C8b', 'remove MassComponent', 'only the removed component disappears; other components keep all property values', d1.filter((x) => x.kind === 'structure' || !x.readOnly).length === 0, d1.slice(0, 5).map((x) => `${x.name}.${x.prop}`).join(', '));
  rec.flag('C8b', 'remove MassComponent', 'removed component no longer in tree', !snapshot(r.tree).has(ids.mass), '');
  // add it back at the same place
  const a = await engine.call('component.add', { docId, type: 'MassComponent', parentId: ids.body1, properties: { componentMass: 0.03, length: 0.03, axialMethod: 'TOP', axialOffset: 0.02 } });
  const snap2 = snapshot(a.tree);
  const d2 = diff(snapshot(r.tree), snap2).filter((x) => x.id !== a.id && noShift(x) && (x.kind === 'structure' || !x.readOnly));
  rec.flag('C8b', 'add MassComponent', 'adding a component leaves all others unchanged', d2.length === 0, d2.slice(0, 5).map((x) => `${x.name}.${x.prop}`).join(', '));
  // move parachute to body2 and back
  const mv = await engine.call('component.move', { docId, id: ids.chute, newParentId: ids.body2 });
  const mvSnap = snapshot(mv.tree);
  rec.eq('C8b', 'move Parachute', 'new parent', ids.body2, mvSnap.get(ids.chute).parentId);
  const d3 = diff(snap2, mvSnap).filter((x) => x.id !== ids.chute && x.id !== ids.body1 && x.id !== ids.body2 && noShift(x) && (x.kind === 'structure' || !x.readOnly));
  rec.flag('C8b', 'move Parachute', 'other components unchanged by the move', d3.length === 0, d3.slice(0, 5).map((x) => `${x.name}.${x.prop}`).join(', '));
  // incompatible add is rejected and changes nothing
  let rejected = false; try { await engine.call('component.add', { docId, type: 'NoseCone', parentId: ids.body1 }); } catch (e) { rejected = e.code === -32004; }
  rec.flag('C8b', 'invalid add', 'NoseCone inside BodyTube is rejected with -32004', rejected, '');
  assertNoFailures(rec, s0);
});

test('C8c: invalid edits are atomic: a rejected component.add / setProperties leaves the design unchanged', async () => {
  const s0 = rec.rows.length;
  const { docId, ids } = await kitchenSink();
  const t0 = (await engine.call('rocket.get', { docId })).tree;
  const n0 = flatten(t0).length;
  let err = null;
  try { await engine.call('component.add', { docId, type: 'MassComponent', parentId: ids.body1, properties: { componentMass: 0.01, noSuchProperty: 1 } }); } catch (e) { err = e; }
  rec.flag('C8c atomicity', 'component.add with an unknown property', 'is rejected', !!err && err.code === -32602, err ? err.code + ' ' + err.message : 'accepted');
  const t1 = (await engine.call('rocket.get', { docId })).tree;
  rec.flag('C8c atomicity', 'component.add with an unknown property', 'no half-created component remains in the design', flatten(t1).length === n0, `components before ${n0}, after ${flatten(t1).length}`, 'BUG #5: Bridge.componentAdd adds the child to the tree BEFORE applying properties; an exception leaves the new default component in the design although the call returned an error');
  const before = snapshot(t1);
  err = null;
  try { await engine.call('component.setProperties', { docId, id: ids.body1, properties: { length: 0.123, noSuchProperty: 1 } }); } catch (e) { err = e; }
  const after = snapshot((await engine.call('rocket.get', { docId })).tree);
  const dd = diff(before, after).filter((x) => x.kind === 'structure' || !x.readOnly);
  rec.flag('C8c atomicity', 'component.setProperties {length ok, bogus}', 'rejected request changes nothing (all-or-nothing)', !!err && dd.length === 0, dd.slice(0, 4).map((x) => x.name + '.' + x.prop + ': ' + x.before + ' -> ' + x.after).join('; '), 'BUG #5: properties are applied one by one; the first valid ones stay applied when a later one throws');
  err = null;
  try { await engine.call('component.setProperties', { docId, id: ids.body1, properties: { length: -1 } }); } catch (e) { err = e; }
  const after2 = (await engine.call('component.get', { docId, id: ids.body1 }));
  rec.flag('C8c atomicity', 'negative length', 'never yields a negative or NaN length in the design', after2.length >= 0 && Number.isFinite(after2.length), 'length now ' + after2.length + (err ? ' (rejected: ' + err.message + ')' : ' (accepted)'));
  assertNoFailures(rec, s0);
});
