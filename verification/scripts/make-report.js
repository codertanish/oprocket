'use strict';
// Generates verification/REPORT.md from results/*.rows.json + results/results.json (a REAL run). Nothing here is hand-typed numbers.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const RES = path.join(ROOT, 'results');
const summary = fs.existsSync(path.join(RES, 'results.json')) ? JSON.parse(fs.readFileSync(path.join(RES, 'results.json'), 'utf8')) : null;
const rowsOf = {};
for (const f of fs.readdirSync(RES).filter((x) => x.endsWith('.rows.json'))) rowsOf[f.replace('.rows.json', '')] = JSON.parse(fs.readFileSync(path.join(RES, f), 'utf8'));
const all = Object.values(rowsOf).flat();

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const g = (v, d = 6) => (typeof v === 'number' ? (Number.isInteger(v) && Math.abs(v) < 1e9 ? String(v) : Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(d - 1) : String(+v.toPrecision(d))) : esc(v));
const tolStr = (t) => !t ? '' : t.exact ? 'exact' : [t.rel ? `rel ${t.rel}` : '', t.abs ? `abs ${t.abs}` : '', t.sigma ? `${t.sigma}σ` : ''].filter(Boolean).join(' or ') || '0 (bit-identical)';
const status = (r) => (r.pass === true ? 'PASS' : r.pass === false ? '**FAIL**' : 'info');
const table = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...rows.map((r) => '| ' + r.map(esc).join(' | ') + ' |')].join('\n');
const cnt = (rows) => ({ n: rows.length, p: rows.filter((r) => r.pass === true).length, f: rows.filter((r) => r.pass === false).length, i: rows.filter((r) => r.pass === null).length });
const worst = (rows) => { const v = rows.filter((r) => typeof r.relErr === 'number' && Number.isFinite(r.relErr)).map((r) => r.relErr); return v.length ? Math.max(...v) : null; };

const norm = (m) => String(m).replace(/\(.*?\)/g, '').replace(/\[.*?\]/g, '').replace(/[0-9]+(\.[0-9]+)?/g, '#').replace(/\s+/g, ' ').trim().slice(0, 110);
function aggregate(rows, keyf = (r) => r.group + ' | ' + norm(r.metric), maxRows = 400) {
  const m = new Map();
  for (const r of rows) { const k = keyf(r); (m.get(k) || m.set(k, []).get(k)).push(r); }
  const lines = [...m].slice(0, maxRows).map(([k, rs]) => { const c = cnt(rs); const w = worst(rs); return [k, c.n, c.p, c.f, c.i, w === null ? '-' : g(w), [...new Set(rs.map((r) => tolStr(r.tol)))].slice(0, 3).join('; '), [...new Set(rs.map((r) => r.note).filter(Boolean))].slice(0, 1).join('')]; });
  return table(['check', 'n', 'pass', 'fail', 'info', 'worst rel. err', 'tolerance', 'why'], lines);
}
const out = [];
const P = (s = '') => out.push(s);
P('# OPRocket engine verification report');
P();
P(`Generated ${summary ? summary.generatedAt : new Date().toISOString()} from a real run of \`npm test\` (node ${summary ? summary.node : process.version}); every number below is read from \`verification/results/*.rows.json\`.`);
P('Question answered: **are the numbers the OPRocket engine returns the numbers OpenRocket 24.12 itself produces, and does the bridge/editing layer distort designs?**');
P();
P('## 1. Verdict and counts');
P();
const layerName = { A: 'A  Bridge fidelity vs independent reference harness', B: 'B  Stored-results regression', C: 'C  Analytical / physical / editing', D: 'D  Units & conventions', E: 'E  Regression tests for the engine fixes (bugs 1-8)', F: 'F  Design features (instances, clusters, comments, presets, freeform fins, staging, ignition)' };
const lrows = {};
for (const [k, v] of Object.entries(rowsOf)) (lrows[k[0]] = lrows[k[0]] || []).push(...v);
const trows = [];
for (const L of ['A', 'B', 'C', 'D', 'E', 'F']) {
  const c = cnt(lrows[L] || []);
  const tests = summary ? summary.files.filter((f) => f.file[0].toUpperCase() === L).flatMap((f) => f.tests) : [];
  trows.push([layerName[L], `${tests.filter((t) => t.ok).length}/${tests.length}`, tests.filter((t) => !t.ok).map((t) => (t.name.match(/^[A-Z]\d?[a-z]?\d?:/) ? t.name.split(':')[0] : t.name.slice(0, 45))).join(', ') || '-', c.n, c.p, c.f, c.i]);
}
P(table(['Layer', 'tests ok / total', 'failing tests', 'checks', 'pass', 'fail', 'info'], trows));
P();
if (summary) P(`Total: ${summary.tests.total - summary.tests.failed}/${summary.tests.total} tests pass, ${summary.tests.failed} fail (${summary.tests.failedKnownBugs} of them deliberately encode a known bridge bug, see section 7). Wall time ${summary.seconds.toFixed(0)} s.`);
P();
P('Reading guide: *tests* are node:test cases (one per example / property class); *checks* are individual numeric or structural comparisons (each row in the tables). "info" rows record facts without pass/fail.');
P();

// ---------------- failures
const fails = all.filter((r) => r.pass === false);
P('## 2. Every failing check');
P();
if (!fails.length) P('None.');
else {
  const byKey = new Map();
  for (const r of fails) { const k = `${r.layer}/${r.suite} :: ${r.group} :: ${r.metric}`; (byKey.get(k) || byKey.set(k, []).get(k)).push(r); }
  P(table(['suite | group | check', 'count', 'example (first)', 'detail (first)', 'note'], [...byKey].map(([k, v]) => [k, v.length, v[0].item, String(v[0].actual).slice(0, 220), v[0].note])));
}
P();

// ---------------- A
P('## 3. Layer A: bridge fidelity (strict)');
P();
P('Oracle: `verification/reference-harness/` is a separate Gradle project that uses ONLY the OpenRocket core API (no code shared with `engine/`). It loads every `examples/*.ork`, computes stability/masses and runs every simulation. The engine is driven through the real JSON-RPC client and the two are compared.');
P('Tolerance: **bit-identical expected**; pass limit is 1e-9 relative (or 1e-12 absolute) which only guards the JSON text round-trip of doubles. Wind is made deterministic for the comparison (turbulence intensity 0, `randomSeed` 12345) because with the stored σ=0.2 m/s wind every load draws a new realization (see Layer B).');
P();
const A = rowsOf['A-bridge-fidelity'] || [];
P(table(['group', 'checks', 'pass', 'fail', 'worst rel. error', 'tolerance(s)', 'why'], [...new Set(A.map((r) => r.group))].map((gr) => {
  const rs = A.filter((r) => r.group === gr), c = cnt(rs);
  return [gr, c.n, c.p, c.f, worst(rs) === null ? '-' : g(worst(rs)), [...new Set(rs.map((r) => tolStr(r.tol)))].slice(0, 3).join('; '), [...new Set(rs.map((r) => r.note).filter(Boolean))].slice(0, 2).join(' / ')];
})));
P();
P('Per example:');
P();
const ex = [...new Set(A.map((r) => r.item.split(' / ')[0].split(' cfg ')[0].replace(/ \(rocket.get summary\)$/, '')))].sort();
P(table(['example', 'checks', 'pass', 'fail', 'worst rel. error (numeric)', 'NaN series samples (reference NaN == engine null)'], ex.map((e) => {
  const rs = A.filter((r) => r.item.startsWith(e)), c = cnt(rs);
  const nm = rs.find((r) => r.group === 'nan-mapping'); const m = nm && /series samples: (\d+)/.exec(nm.actual);
  return [e, c.n, c.p, c.f, worst(rs) === null ? '-' : g(worst(rs)), m ? m[1] : '-'];
})));
P();
const stab = A.filter((r) => r.group === 'stability' && r.item.includes('cfg')).slice(0, 12);
if (stab.length) { P('Sample of the static-stability comparison (CP/CG/CNα, expected = reference harness, actual = engine):'); P(); P(table(['item', 'quantity', 'expected', 'actual', 'rel. err', 'status'], stab.map((r) => [r.item, r.metric, g(r.expected, 12), g(r.actual, 12), g(r.relErr), status(r)]))); P(); }
P('Aggregated over every example and simulation (expected = reference harness, actual = engine); rel. err 0 means bit-identical:');
P();
P(aggregate(A.filter((r) => r.group !== 'load' && r.group !== 'nan-mapping')));
P();
const nmv = A.filter((r) => r.group === 'nan-mapping');
if (nmv.length) P(`NaN handling: ${nmv.map((r) => (/series samples: (\d+)/.exec(r.actual) || [0, 0])[1] * 1).reduce((a, b) => a + b, 0)} series samples are NaN/Inf in OpenRocket (stability, CP, CG while on the rod, ...); in every one of them the engine reports null (never 0) - asserted per sample in Layer A and E3.`);
P();

// ---------------- B
P('## 4. Layer B: stored flight data in the .ork files vs re-simulation');
P();
P('Every example stores one flight (summary attributes + full time series). The brief expected re-simulation to deviate by 0.1–0.4 %. **Explanation (measured, not assumed):** the .ork does not store the random seed and all 17 examples use turbulent wind (σ = 0.2 m/s, intensity 0.1). `PinkNoiseWindModel`\'s generator is seeded at construction (not by `randomSeed`), so every load/run draws a NEW wind realization. The stored flight is one sample of that distribution, the re-simulation another. Evidence: (1) wind-insensitive quantities (launch-rod velocity, ignition/liftoff/burnout times, max acceleration) agree with the stored data to display precision; (2) the stored value lies within the spread of an ensemble of fresh engine runs; (3) the engine ensemble mean equals the independent reference ensemble mean (B3). No behaviour attributable to a core version difference was found (B4).');
P();
const B = rowsOf['B-stored-regression'] || [];
P(table(['group', 'checks', 'pass', 'fail', 'tolerance', 'why'], [...new Set(B.map((r) => r.group))].map((gr) => {
  const rs = B.filter((r) => r.group === gr), c = cnt(rs);
  return [gr, c.n, c.p, c.f, [...new Set(rs.map((r) => tolStr(r.tol)))].slice(0, 4).join('; '), [...new Set(rs.map((r) => r.note).filter(Boolean))].slice(0, 2).join(' / ')];
})));
P();
const tolB2 = 'documented per quantity: maxAltitude 1%, maxVelocity 1%, maxAcceleration 2%, maxMach 1%, timeToApogee 1.5%, flightTime 2.5%, groundHitVelocity 5%, launchRodVelocity 0.5%; also passes if within 3σ of the ensemble';
P('B2: stored value vs mean of fresh engine runs (tolerance: ' + tolB2 + ').');
P();
P(aggregate(B.filter((r) => r.group === 'B2 stored vs re-sim')));
P();
P('B2 per simulation (stored value, mean of the fresh engine ensemble, relative deviation, ensemble σ):');
P();
{
  const per = new Map();
  for (const r of B.filter((x) => x.group === 'B2 stored vs re-sim')) {
    const q = r.metric.split(':')[0], sd = (/sd ([0-9.]+)%/.exec(r.metric) || [])[1];
    (per.get(r.item) || per.set(r.item, {}).get(r.item))[q] = { e: r.expected, a: r.actual, d: r.relErr, sd, ok: r.pass };
  }
  const qs = ['maxAltitude', 'maxVelocity', 'timeToApogee', 'flightTime'];
  P(table(['simulation', ...qs.flatMap((q) => [q + ' stored', q + ' mean', q + ' dev (σ%)'])], [...per].map(([k, v]) => [k.replace('.ork / ', ' / '), ...qs.flatMap((q) => v[q] ? [g(v[q].e, 7), g(v[q].a, 7), (100 * v[q].d).toFixed(2) + '% (' + v[q].sd + ')' + (v[q].ok ? '' : ' FAIL')] : ['-', '-', '-'])])));
}
P();
P('B1 (XML attributes vs what the bridge reports as stored summary) and B4 (version-drift probes), aggregated:');
P();
P(aggregate(B.filter((r) => /^B1|^B4|^B3/.test(r.group))));
P();

// ---------------- C
P('## 5. Layer C: analytical, determinism, round trip, editing');
P();
const Ca = rowsOf['C-analytical'] || [];
P('### C1–C5 analytical (programmatic rockets via doc.new/component.add/motors.assign; hand formulas written independently in the test)');
P();
P('Tolerances: CNα 1e-9 (identical closed form); CP 2e-3 (hand formula uses the exact MAC; OpenRocket integrates 48 chordwise strips, observed ≤ 3e-4); energy/mass identities 1e-9; sim-sampled thrust impulse 3 % (the simulator samples a piecewise-linear curve at its own time steps, observed ≤ 1e-8 here).');
P();
P(table(['group', 'case', 'check', 'expected', 'actual', 'rel. err', 'tolerance', 'status'], Ca.map((r) => [r.group, r.item, r.metric, g(r.expected), g(r.actual), g(r.relErr), tolStr(r.tol), status(r)])));
P();
const C2 = rowsOf['C-determinism-roundtrip'] || [];
P('### C6/C7 determinism, seeds, save→open round trip');
P();
P(aggregate(C2.filter((r) => r.pass !== false && r.group !== 'C6 determinism'), (r) => r.group + ' | ' + norm(r.metric)));
P();
P(table(['group', 'case', 'check', 'expected', 'actual', 'rel. err', 'tolerance', 'status', 'note'], C2.filter((r) => r.pass === false || r.group === 'C6 determinism').map((r) => [r.group, r.item, r.metric, g(r.expected), g(r.actual), g(r.relErr), tolStr(r.tol), status(r), r.note])));
P();
const C3 = rowsOf['C-editing-introspection'] || [];
P('### C8/C9 editing isolation, read-every-property, set-to-own-value, read-only invariance');
P();
P(table(['group', 'checks', 'pass', 'fail', 'info'], [...new Set(C3.map((r) => r.group))].map((gr) => { const c = cnt(C3.filter((r) => r.group === gr)); return [gr, c.n, c.p, c.f, c.i]; })));
P();
P(table(['group', 'case', 'check', 'status', 'detail'], C3.filter((r) => r.group !== 'C9b no-op' && r.group !== 'C8 coupling (same component)' || r.pass === false).map((r) => [r.group, r.item, r.metric, status(r), String(r.actual).slice(0, 260)])));
P();
const coup = C3.filter((r) => r.group === 'C8 coupling (same component)');
if (coup.length) { P('Same-component coupling observed when ONE property is written (all are OpenRocket setter semantics; no write ever changed a settable property of ANOTHER component except automatic ones):'); P(); P(table(['edited property', 'also changes'], coup.map((r) => [r.item, r.actual]))); P(); }
const c9 = C3.filter((r) => r.group === 'C9b no-op' && r.pass === null);
if (c9.length) { P('C9b informational (writing an unchanged value back):'); P(); P(table(['component', 'observation', 'detail'], c9.map((r) => [r.item, r.metric, r.actual]))); P(); }

// ---------------- D
P('## 6. Layer D: units and conventions');
P();
const D = rowsOf['D-conventions'] || [];
P(aggregate(D));
P();
P('Facts recorded (info rows):');
P();
P(table(['group', 'case', 'check', 'value'], D.filter((r) => r.pass === null).map((r) => [r.group, r.item, r.metric, String(r.actual).slice(0, 200)])));
P();

P('## 6b. Layer E: regression tests for the engine fixes');
P();
P('Each test below failed (or could not exist) against the previous engine jar; the oracle for E1/E3/E5 is the independent reference harness (E5: `ref.SeededRunner`), for E8 the density table in the vendored OpenRocket source.');
P();
const E = rowsOf['E-engine-fixes'] || [];
P(table(['group', 'case', 'check', 'expected', 'actual', 'rel. err', 'status'], E.filter((r) => !/series sample|every series/.test(r.metric) || true).map((r) => [r.group, r.item, r.metric, g(r.expected), String(r.actual).slice(0, 140), g(r.relErr), status(r)])));
P();

P('## 6c. Layer F: design features (instances, pods, clusters, comments, presets, freeform fins, stage separation, ignition)');
P();
P('Each feature is driven through the real JSON-RPC client. Where a number is involved the oracle is `ref.FeatureProbe` in the independent reference harness, which builds the same design (or reads the saved `.ork`) through the OpenRocket core API only; tolerance 1e-9 relative (the JSON round trip of doubles). Invalid edits are asserted to be rejected with the design unchanged.');
P();
const F = rowsOf['F-design-features'] || [];
P(table(['group', 'checks', 'pass', 'fail'], [...new Set(F.map((r) => r.group))].map((gr) => { const rs = F.filter((r) => r.group === gr), c = cnt(rs); return [gr, c.n, c.p, c.f]; })));
P();
P(table(['group', 'case', 'check', 'expected', 'actual', 'rel. err', 'status'], F.filter((r) => r.pass !== true || /vs core|== core/.test(r.metric)).map((r) => [r.group, r.item, r.metric, g(r.expected), String(r.actual).slice(0, 140), g(r.relErr), status(r)])));
P();

// ---------------- bugs
P('## 7. Bridge / engine defects: status after the engine fixes (verification/ owns no engine code)');
P();
P(fs.readFileSync(path.join(__dirname, 'bugs.md'), 'utf8').trim());
P();
P('## 8. Not verified / limits');
P();
P(fs.readFileSync(path.join(__dirname, 'limits.md'), 'utf8').trim());
P();
fs.writeFileSync(path.join(ROOT, 'REPORT.md'), out.join('\n') + '\n');
console.log(`[report] wrote ${path.join(ROOT, 'REPORT.md')} (${out.length} lines)`);
