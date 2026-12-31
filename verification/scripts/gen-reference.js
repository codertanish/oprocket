'use strict';
// Builds the independent reference harness (own Gradle project, OpenRocket core API only) and generates reference JSON
// for every examples/*.ork into verification/.cache/ref. Usage: node scripts/gen-reference.js [--reps N] [--force]
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, EXAMPLES, CACHE } = require('../lib/common');

const harness = path.join(__dirname, '..', 'reference-harness');
const jar = path.join(harness, 'build', 'libs', 'reference-harness.jar');
const args = process.argv.slice(2);
const force = args.includes('--force');
const reps = args.includes('--reps') ? args[args.indexOf('--reps') + 1] : '8';

function newestMtime(dir) {
  let m = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    m = Math.max(m, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return m;
}

if (!fs.existsSync(jar) || fs.statSync(jar).mtimeMs < newestMtime(path.join(harness, 'src'))) {
  console.log('[ref] building reference harness ...');
  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const r = spawnSync(path.join(harness, gradlew), ['--offline', 'shadowJar', '-q'], { cwd: harness, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    const r2 = spawnSync(path.join(harness, gradlew), ['shadowJar', '-q'], { cwd: harness, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r2.status !== 0) process.exit(r2.status || 1);
  }
}
const out = path.join(CACHE, 'ref');
fs.mkdirSync(out, { recursive: true });
const files = fs.readdirSync(EXAMPLES).filter((f) => f.endsWith('.ork')).sort();
const stamp = path.join(CACHE, 'ref.stamp.json');
const jarM = fs.statSync(jar).mtimeMs;
const exM = Math.max(...files.map((f) => fs.statSync(path.join(EXAMPLES, f)).mtimeMs));
if (!force && fs.existsSync(stamp)) {
  const s = JSON.parse(fs.readFileSync(stamp, 'utf8'));
  if (s.jarM === jarM && s.exM === exM && s.reps === reps && files.every((f) => fs.existsSync(path.join(out, f.replace(/\.ork$/, '.json'))))) {
    console.log('[ref] reference data up to date (use --force to regenerate)');
    seeded();
    process.exit(0);
  }
}
console.log(`[ref] generating reference results for ${files.length} examples (reps=${reps}) ...`);
const t0 = Date.now();
const log = fs.openSync(path.join(CACHE, 'ref-gen.log'), 'w');
const r = spawnSync('java', ['-Xss4m', '-jar', jar, '--out', out, '--reps', reps, ...files.map((f) => path.join(EXAMPLES, f))], { stdio: ['ignore', log, log], cwd: ROOT });
if (r.status !== 0) { console.error('[ref] reference generation FAILED, see .cache/ref-gen.log'); process.exit(r.status || 1); }
fs.writeFileSync(stamp, JSON.stringify({ jarM, exM, reps, seconds: (Date.now() - t0) / 1000 }));
seeded();
console.log(`[ref] done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);

// seeded-turbulence oracle (ref.SeededRunner): sim 0 of four examples with the stored turbulent wind, wind generator + stepper seeded
function seeded() {
  const dir = path.join(CACHE, 'ref-seeded');
  const sel = ['A simple model rocket', 'Two stage high power rocket', 'Dual parachute deployment', 'Clustered motors'].map((n) => path.join(EXAMPLES, n + '.ork'));
  const stampS = path.join(dir, '.stamp');
  if (fs.existsSync(stampS) && Number(fs.readFileSync(stampS, 'utf8')) === fs.statSync(jar).mtimeMs && sel.every((p) => fs.existsSync(path.join(dir, path.basename(p).replace(/\.ork$/, '.json'))))) return;
  fs.mkdirSync(dir, { recursive: true });
  const lg = fs.openSync(path.join(CACHE, 'ref-seeded.log'), 'w');
  const q = spawnSync('java', ['-Xss4m', '-cp', jar, 'ref.SeededRunner', dir, ...sel], { stdio: ['ignore', lg, lg], cwd: ROOT });
  if (q.status !== 0) { console.error('[ref] seeded generation FAILED, see .cache/ref-seeded.log'); process.exit(q.status || 1); }
  fs.writeFileSync(stampS, String(fs.statSync(jar).mtimeMs));
}
