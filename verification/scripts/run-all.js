'use strict';
// npm test: (1) make sure the independent reference data exists, (2) run every test file with node:test (in parallel, each file has its own
// engine JVM), (3) write results/results.json (machine readable), (4) generate REPORT.md from the real run. Exit 1 if ANY test fails.
// Tests that encode a known bridge bug are listed in KNOWN_BUGS: they are still real failures (exit code 1), they are only labelled.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const RESULTS = path.join(ROOT, 'results');
fs.mkdirSync(RESULTS, { recursive: true });
const CONCURRENCY = Number(process.env.CONCURRENCY || 3);

// bugs 1-8 are fixed in the engine; a failing test is now a regression unless listed here
const KNOWN_BUGS = [];

if (!process.argv.includes('--skip-ref')) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'gen-reference.js')], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) { console.error('reference generation failed'); process.exit(2); }
}

const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const files = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.js')).sort().filter((f) => !only || only.some((o) => f.startsWith(o)));

function runFile(f) {
  return new Promise((resolve) => {
    const tapFile = path.join(RESULTS, f.replace('.test.js', '.tap'));
    const t0 = Date.now();
    const p = spawn(process.execPath, ['--test', '--test-reporter=tap', `--test-reporter-destination=${tapFile}`, '--test-reporter=spec', '--test-reporter-destination=stdout', path.join('test', f)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => {
      fs.writeFileSync(path.join(RESULTS, f.replace('.test.js', '.log')), out);
      const tap = fs.existsSync(tapFile) ? fs.readFileSync(tapFile, 'utf8') : '';
      const tests = [];
      for (const line of tap.split(/\r?\n/)) {
        const m = line.match(/^(not )?ok \d+ - (.*?)(?: # .*)?$/); // top-level lines only (no indent)
        if (m) tests.push({ name: m[2], ok: !m[1] });
      }
      // first failure message per test (from the YAML block under 'not ok')
      const lines = tap.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^not ok \d+ - (.*?)(?: # .*)?$/);
        if (!m) continue;
        const t = tests.find((x) => x.name === m[1]); const msg = [];
        for (let j = i + 1; j < lines.length && /^\s/.test(lines[j]); j++) if (/error:|failed comparison|\|/.test(lines[j])) msg.push(lines[j].trim());
        if (t) { t.error = msg.slice(0, 6).join(' / ').slice(0, 700); const kb = KNOWN_BUGS.find(([re]) => re.test(t.name)); if (kb) t.knownBug = kb[1]; }
      }
      resolve({ file: f, exitCode: code, seconds: (Date.now() - t0) / 1000, tests });
    });
  });
}

(async () => {
  const t0 = Date.now();
  const queue = [...files].sort((a, b) => (a.startsWith('a-') ? -1 : b.startsWith('a-') ? 1 : 0)); // longest first
  const done = [];
  async function worker() { while (queue.length) { const f = queue.shift(); console.log(`[run] ${f}`); const r = await runFile(f); console.log(`[done] ${f}: ${r.tests.filter((t) => t.ok).length} ok, ${r.tests.filter((t) => !t.ok).length} not ok (${r.seconds.toFixed(0)} s)`); done.push(r); } }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));
  done.sort((a, b) => a.file.localeCompare(b.file));

  // row-level statistics from the Recorder dumps
  const layers = {};
  for (const f of fs.readdirSync(RESULTS).filter((x) => x.endsWith('.rows.json'))) {
    const rows = JSON.parse(fs.readFileSync(path.join(RESULTS, f), 'utf8'));
    const layer = f[0];
    const L = (layers[layer] = layers[layer] || { rows: 0, pass: 0, fail: 0, info: 0, suites: [] });
    L.rows += rows.length; L.pass += rows.filter((r) => r.pass === true).length; L.fail += rows.filter((r) => r.pass === false).length; L.info += rows.filter((r) => r.pass === null).length; L.suites.push(f.replace('.rows.json', ''));
  }
  const summary = {
    generatedAt: new Date().toISOString(), seconds: (Date.now() - t0) / 1000, node: process.version,
    files: done, layers,
    tests: { total: done.reduce((n, d) => n + d.tests.length, 0), failed: done.reduce((n, d) => n + d.tests.filter((t) => !t.ok).length, 0), failedKnownBugs: done.reduce((n, d) => n + d.tests.filter((t) => !t.ok && t.knownBug).length, 0) },
  };
  summary.tests.failedKnownBugs = done.reduce((n, d) => n + d.tests.filter((t) => !t.ok && t.knownBug).length, 0);
  fs.writeFileSync(path.join(RESULTS, 'results.json'), JSON.stringify(summary, null, 1));
  spawnSync(process.execPath, [path.join(__dirname, 'make-report.js')], { cwd: ROOT, stdio: 'inherit' });
  console.log(`\n=== ${summary.tests.total - summary.tests.failed}/${summary.tests.total} tests passed; ${summary.tests.failed} failed (${summary.tests.failedKnownBugs} are known bridge bugs) in ${summary.seconds.toFixed(0)} s ===`);
  for (const [k, v] of Object.entries(layers)) console.log(`layer ${k}: ${v.pass} pass / ${v.fail} fail / ${v.info} info rows`);
  process.exit(summary.tests.failed ? 1 : 0);
})();
