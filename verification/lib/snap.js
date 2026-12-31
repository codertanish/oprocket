'use strict';
// Snapshot / diff helpers for rocket trees returned by the bridge.

// Properties that are corrupted by BRIDGE BUG #1 (AxialStage.getRelativeToStage() has a side effect: --stageNumber on every read).
// They are excluded from tree comparisons so that the other comparisons remain meaningful; the bug itself is asserted separately
// in c3-editing-introspection.test.js ("introspection is read-only").
const BUG1_PROPS = new Set(['relativeToStage', 'stageNumber', 'stageActive']);

function flatten(tree) { const o = []; (function w(n, parent) { o.push({ node: n, parent }); n.children.forEach((c) => w(c, n)); })(tree, null); return o; }

/** id -> {type,name,parentId,props:{}, ro:{name:true}} */
function snapshot(tree, { exclude = BUG1_PROPS, includeDerived = true } = {}) {
  const m = new Map();
  for (const { node: n, parent } of flatten(tree)) {
    const props = {}, ro = {};
    for (const p of n.properties) { if (exclude.has(p.name)) continue; props[p.name] = p.value; ro[p.name] = p.readOnly; }
    // override* getters report the computed value when no override is active (and throw before any aerodynamic calc ran); not design state
    if (props.cDOverridden === false) delete props.overrideCD;
    if (props.cGOverridden === false) delete props.overrideCGX;
    if (props.massOverridden === false) delete props.overrideMass;
    m.set(n.id, { id: n.id, type: n.type, name: n.name, parentId: parent ? parent.id : null, order: parent ? parent.children.findIndex((c) => c.id === n.id) : 0, props, ro, derived: { absX: n.absX, length: n.length, mass: n.mass, totalMass: n.totalMass, cgx: n.cg && n.cg.x } });
  }
  return m;
}

function same(a, b, tol = 1e-12) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === b) return true;
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return a === b;
}

/** list of {id,type,name,prop,before,after,readOnly,kind:'prop'|'structure'} */
function diff(a, b, tol = 1e-12) {
  const out = [];
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) { out.push({ id, type: x.type, name: x.name, prop: '*', before: 'present', after: 'missing', kind: 'structure' }); continue; }
    if (x.parentId !== y.parentId || x.order !== y.order) out.push({ id, type: x.type, name: x.name, prop: '(parent/order)', before: x.parentId + '#' + x.order, after: y.parentId + '#' + y.order, kind: 'structure' });
    for (const k of new Set([...Object.keys(x.props), ...Object.keys(y.props)])) {
      if (!same(x.props[k], y.props[k], tol)) out.push({ id, type: x.type, name: x.name, prop: k, before: x.props[k], after: y.props[k], readOnly: x.ro[k], kind: 'prop' });
    }
  }
  for (const [id, y] of b) if (!a.has(id)) out.push({ id, type: y.type, name: y.name, prop: '*', before: 'missing', after: 'present', kind: 'structure' });
  return out;
}

module.exports = { BUG1_PROPS, snapshot, diff, same, flatten };
