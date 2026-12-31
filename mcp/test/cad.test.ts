/** CAD export / import tools: formats, round trip through the engine, hand-made "from Onshape" file, path safety. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE, REPO, startSession, type Session } from "./helpers.js";

let root: string;
let outside: string;
let s: Session;
const FIXTURE = path.join(REPO, "packages", "cad", "test", "fixtures", "onshape-style.step");

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-cad-root-"));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-cad-out-"));
  s = await startSession({ OPROCKET_MCP_ROOTS: root });
});
afterAll(async () => {
  await s?.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

async function openExample(name = EXAMPLE): Promise<string> {
  const o = await s.call("oprocket_open_rocket", { path: name });
  expect(o.isError, o.text).toBe(false);
  return o.data.rocket_id as string;
}

describe("registration", () => {
  it("lists the CAD tools with correct annotations and the rules resource", async () => {
    const { tools } = await s.client.listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const n of ["oprocket_export_cad", "oprocket_import_cad", "oprocket_cad_naming_rules"]) expect(by[n], n).toBeTruthy();
    expect(by.oprocket_cad_naming_rules.annotations!.readOnlyHint).toBe(true);
    expect(by.oprocket_export_cad.annotations!.destructiveHint).toBe(true);
    const res = await s.client.listResources();
    expect(res.resources.map((r) => r.uri)).toContain("oprocket://cad-rules");
    const rules = await s.client.readResource({ uri: "oprocket://cad-rules" });
    expect((rules.contents[0] as { text: string }).text).toMatch(/BT_/);
  });
  it("describes the naming rules, axis and units", async () => {
    const r = await s.call("oprocket_cad_naming_rules");
    expect(r.isError, r.text).toBe(false);
    const prefixes = r.data.prefixes.map((p: { prefix: string }) => p.prefix);
    for (const p of ["NC", "BT", "TR", "FIN", "IT", "CR", "BH", "MASS", "IGNORE"]) expect(prefixes).toContain(p);
    expect(r.data.units).toBe("mm");
    expect(r.text).toMatch(/\+X/);
    expect(r.data.hints.map((h: { key: string }) => h.key)).toContain("count");
  });
});

describe("export", () => {
  it("writes a STEP file with one named product per component", async () => {
    const id = await openExample();
    const file = path.join(root, "simple.step");
    const r = await s.call("oprocket_export_cad", { rocket_id: id, path: file });
    expect(r.isError, r.text).toBe(false);
    const text = fs.readFileSync(file, "utf8");
    expect(text.startsWith("ISO-10303-21;")).toBe(true);
    expect(text).toContain("NC_Nose cone");
    expect(text).toContain("BT_Body tube");
    expect(r.data.files[0].path).toBe(file);
    expect(r.data.parts.length).toBe(13);
    expect(r.data.units).toBe("mm");
    expect((text.match(/MANIFOLD_SOLID_BREP/g) ?? []).length).toBe(13);
  });
  it("adds the extension, supports other axes, and writes flat profiles, tables and per-part STL", async () => {
    const id = await openExample();
    const a = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "z-up"), axis: "-Z" });
    expect(a.isError, a.text).toBe(false);
    expect(fs.existsSync(path.join(root, "z-up.step"))).toBe(true);
    const dxf = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "profiles.dxf"), format: "dxf" });
    expect(fs.readFileSync(path.join(root, "profiles.dxf"), "utf8")).toMatch(/SECTION/);
    expect(dxf.isError).toBe(false);
    const svg = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "profiles.svg"), format: "svg" });
    expect(svg.isError, svg.text).toBe(false);
    const csv = await s.call("oprocket_export_cad", { rocket_id: id, path: root + path.sep, format: "csv" });
    expect(csv.isError, csv.text).toBe(false);
    expect(fs.readdirSync(root).some((f) => f.endsWith("-parts.csv"))).toBe(true);
    const dir = path.join(root, "stl");
    const stl = await s.call("oprocket_export_cad", { rocket_id: id, path: dir, format: "stl-parts" });
    expect(stl.isError, stl.text).toBe(false);
    expect(fs.readdirSync(dir).length).toBe(stl.data.parts.length);
    const one = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "all.stl"), format: "stl" });
    expect(one.isError, one.text).toBe(false);
    expect(fs.readFileSync(path.join(root, "all.stl"), "utf8")).toMatch(/^solid /);
  });
  it("does not replace files unless asked, and checks the extension", async () => {
    const id = await openExample();
    const file = path.join(root, "twice.step");
    expect((await s.call("oprocket_export_cad", { rocket_id: id, path: file })).isError).toBe(false);
    const again = await s.call("oprocket_export_cad", { rocket_id: id, path: file });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/overwrite=true/);
    expect((await s.call("oprocket_export_cad", { rocket_id: id, path: file, overwrite: true })).isError).toBe(false);
    const bad = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "x.txt") });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/\.step/);
  });
  it("rejects bad input", async () => {
    const id = await openExample();
    const unknownField = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "a.step"), colour: "red" });
    expect(unknownField.isError).toBe(true);
    const badFormat = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "a.obj"), format: "obj" });
    expect(badFormat.isError).toBe(true);
    const badAxis = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(root, "a.step"), axis: "up" });
    expect(badAxis.isError).toBe(true);
    const noRocket = await s.call("oprocket_export_cad", { rocket_id: "doc-999", path: path.join(root, "a.step") });
    expect(noRocket.isError).toBe(true);
    expect(fs.existsSync(path.join(root, "a.step"))).toBe(false);
  });
});

describe("path safety", () => {
  it("refuses writes outside the allowed folder, '..' segments and the examples folder", async () => {
    const id = await openExample();
    const out = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(outside, "o.step") });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/only allows files inside/);
    expect(fs.existsSync(path.join(outside, "o.step"))).toBe(false);
    const dots = await s.call("oprocket_export_cad", { rocket_id: id, path: `${root}${path.sep}..${path.sep}${path.basename(outside)}${path.sep}p.step` });
    expect(dots.isError).toBe(true);
    expect(dots.text).toMatch(/'\.\.'/);
    expect(fs.existsSync(path.join(outside, "p.step"))).toBe(false);
    const ex = await s.call("oprocket_list_examples");
    const exDir = ex.data.directory as string;
    const inEx = await s.call("oprocket_export_cad", { rocket_id: id, path: path.join(exDir, "evil.step") });
    expect(inEx.isError).toBe(true);
    expect(fs.existsSync(path.join(exDir, "evil.step"))).toBe(false);
  });
  it("refuses to read outside the allowed folder and files of the wrong type", async () => {
    fs.copyFileSync(FIXTURE, path.join(outside, "in.step"));
    const r = await s.call("oprocket_import_cad", { path: path.join(outside, "in.step"), preview_only: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/only allows files inside/);
    const txt = path.join(root, "notes.txt");
    fs.writeFileSync(txt, "hello");
    const t = await s.call("oprocket_import_cad", { path: txt });
    expect(t.isError).toBe(true);
    expect(t.text).toMatch(/Only \.step/);
    const missing = await s.call("oprocket_import_cad", { path: path.join(root, "nope.step") });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/not found/);
  });
  it("reports a file that is not STEP clearly", async () => {
    const f = path.join(root, "bogus.step");
    fs.writeFileSync(f, "this is not a step file");
    const r = await s.call("oprocket_import_cad", { path: f, preview_only: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not a STEP file/);
  });
});

describe("round trip through the engine", () => {
  it("export -> import gives the same components and dimensions", async () => {
    const id = await openExample();
    const file = path.join(root, "rt.step");
    expect((await s.call("oprocket_export_cad", { rocket_id: id, path: file })).isError).toBe(false);
    const pre = await s.call("oprocket_import_cad", { path: file, preview_only: true });
    expect(pre.isError, pre.text).toBe(false);
    expect(pre.data.preview).toBe(true);
    expect(pre.data.counts.imported).toBe(11);
    expect(pre.data.counts.errors).toBe(0);
    const made = await s.call("oprocket_import_cad", { path: file, name: "Round trip" });
    expect(made.isError, made.text).toBe(false);
    const nid = made.data.rocket_id as string;
    expect(nid).not.toBe(id);
    expect(made.data.failed).toEqual([]);
    const a = (await s.call("oprocket_get_rocket", { rocket_id: id })).data.summary;
    const b = (await s.call("oprocket_get_rocket", { rocket_id: nid })).data.summary;
    expect(b.name).toBe("Round trip");
    expect(b.length.value).toBeCloseTo(a.length.value, 4);
    expect(b.max_diameter.value).toBeCloseTo(a.max_diameter.value, 4);
    expect(b.stage_count).toBe(a.stage_count);
    // the geometry (not the materials) decides the aerodynamics: CP lands in the same place
    expect(b.cp_x_from_nose.value).toBeCloseTo(a.cp_x_from_nose.value, 3);
    const fins = (await s.call("oprocket_get_rocket", { rocket_id: nid })).text;
    expect(fins).toMatch(/Trapezoidal fin set/);
  });
});

describe("a hand-made file as it would come from Onshape", () => {
  const file = () => path.join(root, "onshape-style.step");
  beforeAll(() => fs.copyFileSync(FIXTURE, file()));
  it("previews how every part is recognised, and says what to do about the rest", async () => {
    const r = await s.call("oprocket_import_cad", { path: file(), preview_only: true });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.source.axis).toBe("-Z");
    expect(r.data.source.unit).toBe("inch");
    const by = Object.fromEntries(r.data.parts.map((p: { name: string }) => [p.name, p]));
    expect(by["NC_Ogive Nose <1>"].component_type).toBe("NoseCone");
    expect(by["bodytube-Lower <1>"].component_type).toBe("BodyTube");
    expect(by["Part 9"].status).toBe("unmatched");
    expect(by["Part 9"].include).toBe(false);
    expect(by["IGNORE_Rail"].status).toBe("ignored");
    expect(r.text).toMatch(/Part 9/);
    expect(r.data.counts.unmatched).toBe(1);
  });
  it("creates the rocket, with a type chosen for the unnamed part", async () => {
    const pre = await s.call("oprocket_import_cad", { path: file(), preview_only: true });
    const key = pre.data.parts.find((p: { name: string }) => p.name === "Part 9").key as string;
    const r = await s.call("oprocket_import_cad", { path: file(), type_overrides: { [key]: "BH" } });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.created.map((c: { type: string }) => c.type).sort()).toEqual(
      ["Bulkhead", "BodyTube", "BodyTube", "CenteringRing", "CenteringRing", "InnerTube", "MassComponent", "NoseCone", "TrapezoidFinSet"].sort()
    );
    expect(r.data.summary.length.value).toBeCloseTo(1.03, 3);
    const rid = r.data.rocket_id as string;
    expect((await s.call("oprocket_get_rocket", { rocket_id: rid })).text).toMatch(/Ogive Nose/);
  });
  it("can import unnamed parts as mass components, and rejects a bad override", async () => {
    const r = await s.call("oprocket_import_cad", { path: file(), unmatched: "mass", preview_only: true });
    expect(r.data.counts.imported).toBe(9);
    const bad = await s.call("oprocket_import_cad", { path: file(), type_overrides: { p1: "WIDGET" } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/not a part type/);
  });
  it("imports a parts table", async () => {
    const csv = path.join(root, "bom.csv");
    fs.writeFileSync(csv, "Name,Length (mm),Outer diameter (mm),Wall thickness (mm),X position (mm)\nNC_Nose,120,40,1.5,0\nBT_Body,400,40,1.5,120\n");
    const r = await s.call("oprocket_import_cad", { path: csv });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.summary.length.value).toBeCloseTo(0.52, 4);
    expect(r.data.summary.max_diameter.value).toBeCloseTo(0.04, 5);
  });
  it("refuses to create from nothing", async () => {
    const f = path.join(root, "nothing.csv");
    fs.writeFileSync(f, "Name,Length\nWidget,10\n");
    const r = await s.call("oprocket_import_cad", { path: f });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Nothing to import/);
  });
});
