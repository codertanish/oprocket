'use strict';
// Shared helpers for the OPRocket verification suite.
const path = require('node:path');
const fs = require('node:fs');
const { EngineClient } = require('@oprocket/engine-client');

const ROOT = path.resolve(__dirname, '..', '..');
const EXAMPLES = path.join(ROOT, 'examples');
const CACHE = path.join(__dirname, '..', '.cache');
const RESULTS = path.join(__dirname, '..', 'results');

function exampleFiles() {
  const re = process.env.EXAMPLES_FILTER ? new RegExp(process.env.EXAMPLES_FILTER, 'i') : null;
  return fs.readdirSync(EXAMPLES).filter((f) => f.endsWith('.ork') && (!re || re.test(f))).sort();
}
function examplePath(f) { return path.join(EXAMPLES, f); }

/** Reference (independent harness) JSON for an example, produced by scripts/gen-reference.js. */
function loadRef(file) {
  const p = path.join(CACHE, 'ref', file.replace(/\.ork$/, '') + '.json');
  if (!fs.existsSync(p)) throw new Error('reference missing: ' + p + ' (run `npm run ref`)');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** Same key mangling the bridge applies to FlightDataType names (documented in PROTOCOL.md). */
function keyOf(name) { return name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase(); }

function relErr(expected, actual) {
  if (expected === actual) return 0;
  const d = Math.abs(actual - expected);
  const s = Math.max(Math.abs(expected), Math.abs(actual));
  return s === 0 ? d : d / s;
}

/**
 * Result recorder. Every comparison is stored as a row {layer, group, item, metric, expected, actual, absErr, relErr,
 * tol, pass, note} and flushed to results/<layer>-<suite>.rows.json; scripts/make-report.js turns them into REPORT.md.
 */
class Recorder {
  constructor(layer, suite) { this.layer = layer; this.suite = suite; this.rows = []; this.notes = []; }
  /** Compare numbers: pass if |a-e| <= abs  OR  relErr <= rel. Returns pass boolean. */
  num(group, item, metric, expected, actual, tol = {}, note) {
    const rel = tol.rel ?? 0, abs = tol.abs ?? 0;
    let pass;
    let ae = NaN, re = NaN;
    if (typeof expected === 'number' && typeof actual === 'number' && Number.isFinite(expected) && Number.isFinite(actual)) {
      ae = Math.abs(actual - expected); re = relErr(expected, actual);
      pass = ae <= abs || re <= rel;
    } else pass = expected === actual || (expected == null && actual == null);
    this.rows.push({ layer: this.layer, suite: this.suite, group, item, metric, expected, actual, absErr: ae, relErr: re, tol: { rel, abs }, pass, note: note || tol.why || '' });
    return pass;
  }
  /** Boolean/structural check (exact). */
  eq(group, item, metric, expected, actual, note) {
    const pass = JSON.stringify(expected) === JSON.stringify(actual);
    this.rows.push({ layer: this.layer, suite: this.suite, group, item, metric, expected: short(expected), actual: short(actual), absErr: NaN, relErr: NaN, tol: { exact: true }, pass, note: note || '' });
    return pass;
  }
  /** Free-form pass/fail row. */
  flag(group, item, metric, pass, detail, note) {
    this.rows.push({ layer: this.layer, suite: this.suite, group, item, metric, expected: '', actual: short(detail), absErr: NaN, relErr: NaN, tol: { exact: true }, pass: !!pass, note: note || '' });
    return !!pass;
  }
  info(group, item, metric, value, note) {
    this.rows.push({ layer: this.layer, suite: this.suite, group, item, metric, expected: '', actual: short(value), absErr: NaN, relErr: NaN, tol: {}, pass: null, note: note || '' });
  }
  failures() { return this.rows.filter((r) => r.pass === false); }
  flush() {
    fs.mkdirSync(RESULTS, { recursive: true });
    fs.writeFileSync(path.join(RESULTS, `${this.layer}-${this.suite}.rows.json`), JSON.stringify(this.rows));
  }
}
function short(v) { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > 300 ? s.slice(0, 300) + '…' : v; }

/** Throw a readable assertion error listing failing rows (limited). */
function assertNoFailures(rec, since = 0) {
  const bad = rec.rows.slice(since).filter((r) => r.pass === false);
  if (bad.length) {
    const lines = bad.slice(0, 12).map((r) => `  ${r.group} | ${r.item} | ${r.metric}: expected=${fmt(r.expected)} actual=${fmt(r.actual)} relErr=${fmt(r.relErr)} tol=${JSON.stringify(r.tol)}`);
    throw new Error(`${bad.length} failed comparison(s):\n` + lines.join('\n') + (bad.length > 12 ? `\n  … +${bad.length - 12} more` : ''));
  }
}
function fmt(v) { return typeof v === 'number' ? v.toPrecision(10) : String(v); }

async function startEngine(opts = {}) {
  const e = new EngineClient();
  await e.start();
  // Tap raw stdout: count protocol lines that are not valid JSON (e.g. bare NaN/Infinity emitted by Gson
  // serializeSpecialFloatingPointValues). EngineClient silently drops such lines, which would make the call hang forever.
  e.badLines = [];
  let buf = '';
  e.proc.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      try { JSON.parse(line); } catch {
        const m = line.match(/.{0,80}(?:-?Infinity|NaN).{0,40}/);
        e.badLines.push(m ? m[0] : line.slice(0, 200));
        // test-side repair shim so the suite can keep going (EngineClient drops the line => caller would hang forever)
        if (opts.repair !== false) {
          try {
            const fixed = JSON.parse(line.replace(/-Infinity/g, '-1e999').replace(/Infinity/g, '1e999').replace(/NaN/g, 'null'));
            const p = e.pending.get(fixed.id);
            if (p) { e.pending.delete(fixed.id); if (fixed.error) p.reject(new Error(fixed.error.message)); else p.resolve(fixed.result); }
          } catch { /* really broken */ }
        }
      }
    }
  });
  // every call gets a timeout so a dropped/unparsable response is reported instead of hanging the suite
  const raw = e.call.bind(e);
  const ms = opts.timeoutMs || 240000;
  e.call = (method, params) => Promise.race([
    raw(method, params),
    new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT after ' + ms + 'ms calling ' + method + ' (engine produced no parsable response; bad lines so far: ' + e.badLines.length + ')')), ms).unref()),
  ]);
  return e;
}

module.exports = { ROOT, EXAMPLES, CACHE, RESULTS, exampleFiles, examplePath, loadRef, keyOf, relErr, Recorder, assertNoFailures, startEngine };
