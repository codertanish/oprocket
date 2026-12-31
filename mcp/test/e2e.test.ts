/**
 * End-to-end tests: the BUILT server (dist/index.js) is started over stdio and driven with the official MCP SDK
 * client against the REAL engine (OpenRocket 24.12 core). Nothing is mocked.
 *
 * Set OPROCKET_ENGINE_JAR to test against a different engine jar.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE, REPO, startSession, type Session } from "./helpers.js";

let s: Session;

beforeAll(async () => {
  s = await startSession();
});
afterAll(async () => {
  await s?.close();
});

const ALL_TOOLS = [
  "oprocket_new_rocket", "oprocket_open_rocket", "oprocket_save_rocket", "oprocket_close_rocket", "oprocket_list_open_rockets", "oprocket_list_examples",
  "oprocket_get_rocket", "oprocket_list_component_types", "oprocket_add_component", "oprocket_edit_component", "oprocket_remove_component", "oprocket_move_component", "oprocket_get_component_properties",
  "oprocket_stability", "oprocket_find_motors", "oprocket_get_motor", "oprocket_assign_motor", "oprocket_clear_motor", "oprocket_list_flight_configs",
  "oprocket_list_simulations", "oprocket_create_simulation", "oprocket_set_simulation_options", "oprocket_run_simulation", "oprocket_get_simulation_results", "oprocket_export_csv", "oprocket_sweep",
];

async function openExample(): Promise<string> {
  const r = await s.call("oprocket_open_rocket", { path: EXAMPLE });
  expect(r.isError, r.text).toBe(false);
  return r.data.rocket_id as string;
}

describe("server surface", () => {
  it("lists every required tool with title, description, annotations and an input schema", async () => {
    const { tools } = await s.client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ALL_TOOLS) expect(names, `missing ${n}`).toContain(n);
    for (const t of tools) {
      expect(t.name.startsWith("oprocket_")).toBe(true);
      expect(t.title, t.name).toBeTruthy();
      expect(t.description!.length, t.name).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe("object");
      const a = t.annotations!;
      expect(typeof a.readOnlyHint, t.name).toBe("boolean");
      expect(typeof a.destructiveHint, t.name).toBe("boolean");
      expect(typeof a.idempotentHint, t.name).toBe("boolean");
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.oprocket_get_rocket.annotations!.readOnlyHint).toBe(true);
    expect(byName.oprocket_remove_component.annotations!.destructiveHint).toBe(true);
    expect(byName.oprocket_run_simulation.annotations!.readOnlyHint).toBe(false);
    // every parameter is documented
    for (const t of tools) {
      const props = (t.inputSchema as any).properties ?? {};
      for (const [k, v] of Object.entries<any>(props)) expect(v.description, `${t.name}.${k}`).toBeTruthy();
    }
  });

  it("exposes the guide + example resources and prompts", async () => {
    const res = await s.client.listResources();
    expect(res.resources.map((r) => r.uri)).toContain("oprocket://guide");
    expect(res.resources.some((r) => r.uri.startsWith("oprocket://examples/"))).toBe(true);
    const guide = await s.client.readResource({ uri: "oprocket://guide" });
    expect((guide.contents[0] as any).text).toMatch(/Bare numbers are SI/);
    const ex = await s.client.readResource({ uri: `oprocket://examples/${encodeURIComponent(EXAMPLE)}` });
    const text = (ex.contents[0] as any).text as string;
    expect(text).toMatch(/Stability/);
    expect(text).toMatch(/NoseCone/);
    const tpls = await s.client.listResourceTemplates();
    expect(tpls.resourceTemplates.map((t) => t.uriTemplate)).toContain("oprocket://examples/{name}");
    const prompts = await s.client.listPrompts();
    expect(prompts.prompts.map((p) => p.name)).toEqual(expect.arrayContaining(["design_rocket_for_altitude", "check_stability"]));
    const p = await s.client.getPrompt({ name: "design_rocket_for_altitude", arguments: { target_altitude: "300 m" } });
    expect((p.messages[0].content as any).text).toMatch(/300 m/);
  });

  it("lists the bundled examples", async () => {
    const r = await s.call("oprocket_list_examples");
    expect(r.isError).toBe(false);
    expect(r.data.examples.map((e: any) => e.name)).toContain(EXAMPLE);
    expect(r.text).toMatch(/A simple model rocket/);
    expect(fs.existsSync(r.data.examples[0].path)).toBe(true);
  });
});

describe("example 'A simple model rocket' (real OpenRocket numbers)", () => {
  let id: string;
  beforeAll(async () => {
    id = await openExample();
  });

  it("get_rocket reports ~2.40 calibers, and keeps doing so on repeated calls", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await s.call("oprocket_get_rocket", { rocket_id: id });
      expect(r.isError, r.text).toBe(false);
      const st = r.data.summary.stability;
      expect(st.calibers_launch).toBeGreaterThan(2.39);
      expect(st.calibers_launch).toBeLessThan(2.41);
      expect(st.verdict).toBe("overstable");
      expect(r.data.summary.length.value).toBeCloseTo(0.4254, 4);
      expect(r.data.summary.length.display).toMatch(/425\.4 mm \(16\.75 in\)/);
      expect(r.data.summary.mass.launch.value).toBeGreaterThan(0.07);
    }
    const r = await s.call("oprocket_get_rocket", { rocket_id: id });
    const types = JSON.stringify(r.data.tree);
    for (const t of ["NoseCone", "BodyTube", "TrapezoidFinSet", "Parachute", "InnerTube"]) expect(types).toContain(t);
    expect(r.text).toMatch(/NoseCone "Nose cone"/);
    expect(r.text).toMatch(/2\.4 calibers/);
  });

  it("stability tool returns CG/CP/margin and a plain-language verdict", async () => {
    const r = await s.call("oprocket_stability", { rocket_id: id, mach: 0.3, aoa_deg: 0 });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.margin_calibers.launch).toBeCloseTo(2.398, 2);
    expect(r.data.cp_x_from_nose.value).toBeCloseTo(0.31977, 4);
    expect(r.data.cg_x_from_nose.launch.value).toBeCloseTo(0.25981, 4);
    expect(r.data.verdict).toBe("overstable");
    expect(r.text).toMatch(/OVERSTABLE/);
    const hi = await s.call("oprocket_stability", { rocket_id: id, mach: 0.8, aoa_deg: 5 });
    expect(hi.isError).toBe(false);
    expect(hi.data.conditions).toEqual({ mach: 0.8, aoa_deg: 5 });
  });

  it("runs simulation 1 with a fixed seed: apogee ~50 m, deterministic, down-sampled table", async () => {
    const sims = await s.call("oprocket_list_simulations", { rocket_id: id });
    expect(sims.data.simulations.length).toBe(5);
    const run = (extra: Record<string, unknown> = {}) =>
      s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: "Simulation 1", options: { randomSeed: 1 }, ...extra });
    const a = await run();
    expect(a.isError, a.text).toBe(false);
    const apogee = a.data.results.apogee.value as number;
    expect(apogee).toBeGreaterThan(49);
    expect(apogee).toBeLessThan(52.5);
    expect(a.data.results.max_velocity.value).toBeGreaterThan(28);
    expect(a.data.results.max_velocity.value).toBeLessThan(31);
    expect(a.data.results.launch_rod_clearance_velocity.value).toBeGreaterThan(15);
    const labels = a.data.events.map((e: any) => e.label);
    for (const l of ["Motor ignition", "Lift-off", "Launch rod clearance", "Motor burnout", "Apogee", "Ground hit"]) expect(labels).toContain(l);
    const tr = a.data.trajectory;
    expect(tr.rows.length).toBeLessThanOrEqual(25);
    expect(tr.rows.length).toBeGreaterThan(15);
    expect(tr.columns.map((c: any) => c.key)).toEqual(
      expect.arrayContaining(["time", "altitude", "vertical_velocity", "mach_number", "thrust"])
    );
    const alt = tr.columns.findIndex((c: any) => c.key === "altitude");
    expect(Math.max(...tr.rows.map((r: number[]) => r[alt]))).toBeCloseTo(apogee, 0);
    expect(a.text).toMatch(/Headline results/);
    expect(a.text).toMatch(/\| time \(s\) \|/);
    // determinism with the seed fixed
    const b = await run({ options: { randomSeed: 1 } });
    expect(b.data.results.apogee.value).toBe(apogee);
    // custom variables and row count
    const c = await run({ variables: ["Total velocity", "angle_of_attack"], max_rows: 8 });
    expect(c.data.trajectory.rows.length).toBeLessThanOrEqual(8);
    expect(c.data.trajectory.columns.map((x: any) => x.key)).toEqual(["time", "total_velocity", "angle_of_attack"]);
    // stored results are retrievable without re-running
    const g = await s.call("oprocket_get_simulation_results", { rocket_id: id, simulation_id: "1", max_rows: 10 });
    expect(g.isError, g.text).toBe(false);
    expect(g.data.results.apogee.value).toBe(apogee);
  });

  it("export_csv writes the time series and refuses to overwrite silently", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-mcp-"));
    const file = path.join(dir, "flight.csv");
    const r = await s.call("oprocket_export_csv", { rocket_id: id, simulation_id: "1", path: file });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.rows).toBeGreaterThan(100);
    expect(fs.readFileSync(file, "utf8")).toMatch(/Altitude/i);
    const again = await s.call("oprocket_export_csv", { rocket_id: id, simulation_id: "1", path: file });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/overwrite=true/);
    const forced = await s.call("oprocket_export_csv", { rocket_id: id, simulation_id: "1", path: file, overwrite: true });
    expect(forced.isError).toBe(false);
  });

  it("editing the fin span (with unit strings) changes stability, and the change is reported", async () => {
    const before = await s.call("oprocket_get_rocket", { rocket_id: id });
    const cal0 = before.data.summary.stability.calibers_launch as number;
    const e = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { height: "45 mm" } });
    expect(e.isError, e.text).toBe(false);
    expect(e.data.changes[0].property).toBe("height");
    expect(e.data.changes[0].after.value).toBeCloseTo(0.045, 9);
    expect(e.data.changes[0].after.display).toMatch(/45 mm \(1\.772 in\)/);
    expect(e.data.stability.calibers_before).toBeCloseTo(cal0, 6);
    expect(e.data.stability.calibers_after).toBeGreaterThan(cal0 + 0.5);
    expect(e.text).toMatch(/Stability: 2\.40 -> 3\.17 cal/);
    // smaller fins -> less stable (SI number, 20 mm)
    const e2 = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { height: 0.02 } });
    expect(e2.data.stability.calibers_after).toBeLessThan(cal0);
    expect(e2.data.stability.calibers_after).toBeCloseTo(0.938, 2);
    expect(e2.data.stability.verdict).toBe("unstable");
    expect(e2.text).toMatch(/Verdict: UNSTABLE/);
    // restore
    await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { height: "30 mm" } });
    const after = await s.call("oprocket_stability", { rocket_id: id });
    expect(after.data.margin_calibers.launch).toBeCloseTo(cal0, 6);
  });

  it("diameter aliases halve into radii and mass strings convert", async () => {
    const e = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Wadding", properties: { componentMass: "2 oz" } });
    expect(e.isError, e.text).toBe(false);
    expect(e.data.changes[0].after.value).toBeCloseTo(0.0566990463, 8);
    await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Wadding", properties: { componentMass: "2 g" } });
    const t = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Body tube", properties: { outerDiameter: "26 mm" } });
    expect(t.data.changes[0].property).toBe("outerRadius");
    expect(t.data.changes[0].after.value).toBeCloseTo(0.013, 9);
    await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Body tube", properties: { outerDiameter: "25 mm" } });
  });

  it("adds a component (and rolls back when a property is invalid)", async () => {
    const before = await s.call("oprocket_get_rocket", { rocket_id: id });
    const massBefore = before.data.summary.mass.launch.value as number;
    const add = await s.call("oprocket_add_component", {
      rocket_id: id,
      type: "MassComponent",
      properties: { name: "Nose weight", componentMass: "10 g", axialOffset: "5 mm", massComponentType: "payload" },
      parent_id: "Nose cone",
    });
    expect(add.isError, add.text).toBe(false);
    expect(add.data.added.type).toBe("MassComponent");
    expect(add.data.summary.mass.launch.value).toBeCloseTo(massBefore + 0.01, 4);
    expect(add.data.summary.cg_x_from_nose.launch.value).toBeLessThan(before.data.summary.cg_x_from_nose.launch.value);
    expect(add.text).toMatch(/Nose weight/);
    // invalid property -> error and the tree is unchanged (no half-added component)
    const count = (r: any) => JSON.stringify(r.data.tree).split('"type":').length;
    const mid = await s.call("oprocket_get_rocket", { rocket_id: id });
    const bad = await s.call("oprocket_add_component", { rocket_id: id, type: "BodyTube", properties: { lenght: "10 mm" } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Unknown property 'lenght'.*Did you mean: length/);
    const post = await s.call("oprocket_get_rocket", { rocket_id: id });
    expect(count(post)).toBe(count(mid));
    // remove it again
    const rm = await s.call("oprocket_remove_component", { rocket_id: id, component_id: add.data.added.id });
    expect(rm.isError, rm.text).toBe(false);
    const done = await s.call("oprocket_get_rocket", { rocket_id: id });
    expect(done.data.summary.mass.launch.value).toBeCloseTo(massBefore, 6);
  });

  it("moves a component to another valid parent", async () => {
    const mv = await s.call("oprocket_move_component", { rocket_id: id, component_id: "Wadding", new_parent_id: "Nose cone" });
    expect(mv.isError, mv.text).toBe(false);
    const nose = mv.data.tree.children[0].children.find((c: any) => c.type === "NoseCone");
    expect(nose.children.map((c: any) => c.name)).toContain("Wadding");
    const back = await s.call("oprocket_move_component", { rocket_id: id, component_id: "Wadding", new_parent_id: "Body tube" });
    expect(back.isError, back.text).toBe(false);
    const bad = await s.call("oprocket_move_component", { rocket_id: id, component_id: "Trapezoidal fin set", new_parent_id: "Nose cone" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/can only go inside BodyTube/);
  });

  it("sweeps wind speed on a temporary copy: monotone apogee, simulation untouched", async () => {
    const optBefore = await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "Simulation 4" });
    const windBefore = optBefore.data.options.windSpeedAverage.value;
    const r = await s.call("oprocket_sweep", {
      rocket_id: id,
      simulation_id: "Simulation 4",
      parameter: "windSpeedAverage",
      values: [0, "5 mph", "10 mph", "20 mph"],
    });
    expect(r.isError, r.text).toBe(false);
    const pts = r.data.points;
    expect(pts.length).toBe(4);
    expect(pts.every((p: any) => p.ok)).toBe(true);
    const ap = pts.map((p: any) => p.apogee.value as number);
    expect(ap[0]).toBeGreaterThan(ap[3]);
    expect(pts[1].display).toMatch(/2\.235 m\/s \(5 mph\)/);
    expect(pts[0].stability_calibers).toBeCloseTo(pts[3].stability_calibers, 6);
    expect(r.text).toMatch(/\| windSpeedAverage \| apogee \(m\)/);
    // untouched
    const sims = await s.call("oprocket_list_simulations", { rocket_id: id });
    expect(sims.data.simulations.length).toBe(5);
    expect(sims.data.simulations.map((x: any) => x.name)).not.toContain("oprocket-sweep-temp");
    const optAfter = await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "Simulation 4" });
    expect(optAfter.data.options.windSpeedAverage.value).toBe(windBefore);
  });

  it("sweeps a component property (fin span) and restores the original value", async () => {
    const r = await s.call("oprocket_sweep", {
      rocket_id: id,
      simulation_id: "Simulation 4",
      component_id: "Trapezoidal fin set",
      parameter: "height",
      range: { from: "20 mm", to: "40 mm", steps: 3 },
    });
    expect(r.isError, r.text).toBe(false);
    const st = r.data.points.map((p: any) => p.stability_calibers as number);
    expect(st[0]).toBeLessThan(st[1]);
    expect(st[1]).toBeLessThan(st[2]);
    expect(st[0]).toBeCloseTo(0.938, 2);
    expect(st[2]).toBeGreaterThan(2);
    expect(r.data.points[0].apogee.value).toBeGreaterThan(r.data.points[2].apogee.value);
    expect(r.data.restored).toMatch(/Restored height/);
    const p = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: "Trapezoidal fin set" });
    const h = p.data.properties.find((x: any) => x.name === "height");
    expect(h.value.value).toBeCloseTo(0.03, 9);
    const g = await s.call("oprocket_get_rocket", { rocket_id: id });
    expect(g.data.summary.stability.calibers_launch).toBeCloseTo(2.398, 2);
  });

  it("random_seed on run_simulation makes runs reproducible; different seeds give different winds", async () => {
    const run = (seed: number) =>
      s.call("oprocket_run_simulation", {
        rocket_id: id, simulation_id: "Simulation 4", random_seed: seed,
        options: { windSpeedAverage: "10 mph", windTurbulenceIntensity: 0.4 }, variables: ["altitude"],
      });
    const a = await run(11);
    const b = await run(11);
    const c = await run(12);
    expect(a.isError, a.text).toBe(false);
    expect(a.text).toMatch(/randomSeed: .* -> 11/);
    expect(b.data.results.apogee.value).toBe(a.data.results.apogee.value);
    expect(b.data.results.ground_hit_velocity.value).toBe(a.data.results.ground_hit_velocity.value);
    expect(c.data.results.apogee.value).not.toBe(a.data.results.apogee.value);
    const opts = await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "Simulation 4" });
    expect(opts.data.options.randomSeed).toBe(12);
  });

  it("sweep random_seed is applied to the temporary copy only and reported", async () => {
    const before = (await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "Simulation 4" })).data.options.randomSeed;
    const a = await s.call("oprocket_sweep", { rocket_id: id, simulation_id: "Simulation 4", parameter: "windSpeedAverage", values: ["5 mph", "15 mph"], random_seed: 777 });
    const b = await s.call("oprocket_sweep", { rocket_id: id, simulation_id: "Simulation 4", parameter: "windSpeedAverage", values: ["5 mph", "15 mph"], random_seed: 777 });
    expect(a.isError, a.text).toBe(false);
    expect(a.data.random_seed).toBe(777);
    expect(a.data.points.map((p: any) => p.apogee.value)).toEqual(b.data.points.map((p: any) => p.apogee.value));
    const after = (await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "Simulation 4" })).data.options.randomSeed;
    expect(after).toBe(before);
  });

  it("edits a parachute's material and deployment (event / altitude / delay) and restores it", async () => {
    const props = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: "Parachute" });
    expect(props.isError, props.text).toBe(false);
    const byName = (r: any, n: string) => r.data.properties.find((p: any) => p.name === n);
    const mat = byName(props, "material");
    expect(mat.options).toEqual(expect.arrayContaining(["Ripstop nylon", "Mylar"]));
    const ev = byName(props, "deployEvent");
    expect(ev.options).toEqual(expect.arrayContaining(["EJECTION", "APOGEE", "ALTITUDE", "NEVER"]));
    const origMat = mat.value, origEv = ev.value;

    const e = await s.call("oprocket_edit_component", {
      rocket_id: id, component_id: "Parachute",
      properties: { material: "Mylar", deployEvent: "ALTITUDE", deployAltitude: "100 ft", deployDelay: "1 s" },
    });
    expect(e.isError, e.text).toBe(false);
    const again = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: "Parachute" });
    expect(byName(again, "material").value).toBe("Mylar");
    expect(byName(again, "deployEvent").value).toBe("ALTITUDE");
    expect(byName(again, "deployAltitude").value.value).toBeCloseTo(30.48, 6);
    expect(byName(again, "deployDelay").value.value).toBeCloseTo(1, 9);

    // it still flies, and the new deployment shows up in the flight (the chute opens on the way down)
    const r = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: "Simulation 1", random_seed: 1 });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.results.apogee.value).toBeGreaterThan(49);
    expect(r.data.events.some((x: any) => /Recovery device deployment/.test(x.label))).toBe(true);

    // bad enum value: nothing changes, options listed
    const bad = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Parachute", properties: { material: "Unobtainium" } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Valid values:.*Ripstop nylon/s);

    await s.call("oprocket_edit_component", {
      rocket_id: id, component_id: "Parachute",
      properties: { material: origMat, deployEvent: origEv, deployAltitude: 0, deployDelay: 0 },
    });
    const restored = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: "Parachute" });
    expect(byName(restored, "material").value).toBe(origMat);
    expect(byName(restored, "deployEvent").value).toBe(origEv);
  });

  it("sweep validates everything up front", async () => {
    const bad = await s.call("oprocket_sweep", { rocket_id: id, simulation_id: "1", parameter: "windSpeedAverage", values: [1, "3 kg"] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/mass but this value must be a velocity/);
    const both = await s.call("oprocket_sweep", { rocket_id: id, simulation_id: "1", parameter: "windSpeedAverage" });
    expect(both.isError).toBe(true);
    expect(both.text).toMatch(/exactly one of 'values'/);
  });

  it("closes a rocket", async () => {
    const extra = await openExample();
    const c = await s.call("oprocket_close_rocket", { rocket_id: extra });
    expect(c.isError).toBe(false);
    const list = await s.call("oprocket_list_open_rockets");
    expect(list.data.rockets.map((r: any) => r.rocket_id)).not.toContain(extra);
    const again = await s.call("oprocket_close_rocket", { rocket_id: extra });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/Unknown rocket_id/);
  });
});

describe("designing a rocket from scratch, motors and flight", () => {
  let id: string;
  let motorDigest: string;

  it("builds nose, body, fins, motor mount and parachute from mm strings", async () => {
    const n = await s.call("oprocket_new_rocket", { name: "MCP test rocket" });
    expect(n.isError, n.text).toBe(false);
    id = n.data.rocket_id;
    expect(n.data.name).toBe("MCP test rocket");

    const nose = await s.call("oprocket_add_component", {
      rocket_id: id, type: "NoseCone",
      properties: { shapeType: "OGIVE", length: "70 mm", aftRadiusAutomatic: false, aftDiameter: "24.8 mm", name: "Nose" },
    });
    expect(nose.isError, nose.text).toBe(false);
    const body = await s.call("oprocket_add_component", {
      rocket_id: id, type: "BodyTube", properties: { length: "250 mm", outerDiameter: "24.8 mm", thickness: "1 mm", name: "Airframe" },
    });
    expect(body.isError, body.text).toBe(false);
    // nose cone must be in front even though it was added first/last
    const stage = body.data.tree.children[0];
    expect(stage.children.map((c: any) => c.type)).toEqual(["NoseCone", "BodyTube"]);

    const fins = await s.call("oprocket_add_component", {
      rocket_id: id, type: "TrapezoidFinSet",
      properties: { finCount: 3, rootChord: "50 mm", tipChord: "25 mm", height: "35 mm", sweep: "25 mm", thickness: "2 mm", axialMethod: "BOTTOM" },
    });
    expect(fins.isError, fins.text).toBe(false);
    expect(fins.data.added.parent_id).toBe(body.data.added.id);

    const mount = await s.call("oprocket_add_component", {
      rocket_id: id, type: "InnerTube",
      properties: { name: "Motor mount", length: "70 mm", outerDiameter: "19 mm", innerDiameter: "18 mm", axialMethod: "BOTTOM" },
    });
    expect(mount.isError, mount.text).toBe(false);
    const chute = await s.call("oprocket_add_component", { rocket_id: id, type: "Parachute", properties: { diameter: "300 mm" } });
    expect(chute.isError, chute.text).toBe(false);
    expect(chute.data.added.parent_id).toBe(body.data.added.id);
    const w = await s.call("oprocket_get_rocket", { rocket_id: id });
    expect(w.data.summary.length.value).toBeCloseTo(0.32, 3);
    expect(w.data.summary.max_diameter.value).toBeCloseTo(0.0248, 4);
    expect(w.data.summary.has_motors).toBe(false);
    // stability without a motor is flagged as misleading
    expect(w.text).toMatch(/no motor is loaded/);
  });

  it("finds an 18 mm C motor, assigns it and re-checks stability", async () => {
    const f = await s.call("oprocket_find_motors", { manufacturer: "Estes", diameter: "18 mm", query: "C6", limit: 5 });
    expect(f.isError, f.text).toBe(false);
    expect(f.data.motors.length).toBeGreaterThan(0);
    const m = f.data.motors[0];
    expect(m.designation).toBe("C6");
    expect(m.diameter.value).toBeCloseTo(0.018, 4);
    expect(m.impulse_class).toBe("C");
    expect(m.digest).toMatch(/^[0-9a-f]{32}$/);
    motorDigest = m.digest;
    const info = await s.call("oprocket_get_motor", { digest: motorDigest, curve_points: 8 });
    expect(info.isError, info.text).toBe(false);
    expect(info.data.total_impulse_ns).toBeGreaterThan(8);
    expect(info.data.thrust_curve.length).toBeGreaterThanOrEqual(8);

    const mountId = (await s.call("oprocket_get_rocket", { rocket_id: id })).data.tree.children[0].children[1].children.find((c: any) => c.type === "InnerTube").id;
    const a = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mountId, digest: motorDigest, delay: "5 s" });
    expect(a.isError, a.text).toBe(false);
    expect(a.data.summary.has_motors).toBe(true);
    expect(a.data.warnings).toEqual([]);
    expect(a.data.summary.flight_config.motors[0].motor).toBe("C6");
    expect(a.data.summary.flight_config.motors[0].delay).toBe(5);
    const stab = await s.call("oprocket_stability", { rocket_id: id });
    expect(stab.data.has_motors).toBe(true);
    expect(stab.data.margin_calibers.launch).toBeGreaterThan(0.5);
    expect(stab.data.margin_calibers.launch).toBeLessThan(6);
    const cfgs = await s.call("oprocket_list_flight_configs", { rocket_id: id });
    expect(cfgs.data.configs.some((c: any) => c.has_motors && c.motors[0].motor === "C6")).toBe(true);
  });

  it("creates a simulation, runs it and gets a real flight", async () => {
    const c = await s.call("oprocket_create_simulation", {
      rocket_id: id, name: "Windy launch", options: { randomSeed: 7, windSpeedAverage: "5 mph", launchRodLength: "1 m", launchRodAngle: "5 deg" },
    });
    expect(c.isError, c.text).toBe(false);
    expect(c.data.options.launchRodAngle.value).toBeCloseTo((5 * Math.PI) / 180, 9);
    expect(c.data.options.windSpeedAverage.value).toBeCloseTo(2.2352, 4);
    const r = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: c.data.simulation.id });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.results.apogee.value).toBeGreaterThan(50);
    expect(r.data.results.apogee.value).toBeLessThan(500);
    expect(r.data.results.time_to_apogee.value).toBeGreaterThan(2);
    // changing the design makes the next run differ, same seed -> deterministic otherwise
    const again = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: c.data.simulation.id });
    expect(again.data.results.apogee.value).toBe(r.data.results.apogee.value);
  });

  it("a plugged motor reports delay null / plugged and still flies", async () => {
    const mountId = (await s.call("oprocket_get_rocket", { rocket_id: id })).data.tree.children[0].children[1].children.find((c: any) => c.type === "InnerTube").id;
    const a = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mountId, digest: motorDigest, delay: "plugged" });
    expect(a.isError, a.text).toBe(false);
    const cfgs = await s.call("oprocket_list_flight_configs", { rocket_id: id });
    const m = cfgs.data.configs.find((c: any) => c.selected).motors[0];
    expect(m.delay_s).toBeNull();
    expect(m.plugged).toBe(true);
    expect(cfgs.text).toMatch(/plugged, no ejection/);
    const sim = (await s.call("oprocket_list_simulations", { rocket_id: id })).data.simulations[0];
    const r = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: sim.id, random_seed: 3, variables: ["altitude"] });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.results.apogee.value).toBeGreaterThan(50);
    // put the 5 s delay back for the following tests
    const back = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mountId, digest: motorDigest, delay: "5 s" });
    expect(back.data.summary.flight_config.motors[0].delay).toBe(5);
  });

  it("clears the motor: config has no motors, mass drops, and running the simulation errors clearly", async () => {
    const before = await s.call("oprocket_get_rocket", { rocket_id: id });
    const mountId = before.data.tree.children[0].children[1].children.find((c: any) => c.type === "InnerTube").id;
    const cl = await s.call("oprocket_clear_motor", { rocket_id: id, mount_id: mountId });
    expect(cl.isError, cl.text).toBe(false);
    expect(cl.data.summary.has_motors).toBe(false);
    expect(cl.data.summary.mass.launch.value).toBeLessThan(before.data.summary.mass.launch.value - 0.015);
    const cfgs = await s.call("oprocket_list_flight_configs", { rocket_id: id });
    expect(cfgs.data.configs.find((c: any) => c.selected).has_motors).toBe(false);
    expect(cfgs.data.configs.find((c: any) => c.selected).motors).toEqual([]);
    const sim = (await s.call("oprocket_list_simulations", { rocket_id: id })).data.simulations[0];
    const r = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: sim.id, variables: ["altitude"] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/has no motor.*oprocket_find_motors.*oprocket_assign_motor.*config_id=/s);
  });

  it("a rocket starts with one real flight config; a simulation made before the motor warns, errors, then works once a motor is assigned", async () => {
    const n = await s.call("oprocket_new_rocket", { name: "no motor yet" });
    const rid = n.data.rocket_id;
    const cfg0 = await s.call("oprocket_list_flight_configs", { rocket_id: rid });
    expect(cfg0.data.configs.length).toBe(1);
    expect(cfg0.data.configs[0].has_motors).toBe(false);
    await s.call("oprocket_add_component", { rocket_id: rid, type: "NoseCone", properties: { length: "60 mm", aftRadiusAutomatic: false, aftDiameter: "25 mm" } });
    await s.call("oprocket_add_component", { rocket_id: rid, type: "BodyTube", properties: { length: "200 mm", outerDiameter: "25 mm" } });
    await s.call("oprocket_add_component", { rocket_id: rid, type: "TrapezoidFinSet", properties: { finCount: 3, rootChord: "50 mm", tipChord: "25 mm", height: "35 mm", sweep: "25 mm" } });
    const mnt = await s.call("oprocket_add_component", { rocket_id: rid, type: "InnerTube", properties: { length: "70 mm", outerDiameter: "19 mm", innerDiameter: "18 mm", axialMethod: "BOTTOM" } });
    const c = await s.call("oprocket_create_simulation", { rocket_id: rid });
    expect(c.isError, c.text).toBe(false);
    expect(c.text).toMatch(/WARNING: no motor is assigned to flight configuration/);
    const r = await s.call("oprocket_run_simulation", { rocket_id: rid, random_seed: 1 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/has no motor.*oprocket_assign_motor.*config_id=/s);
    // assign without config_id -> goes to the (only) real config, which the simulation uses
    const a = await s.call("oprocket_assign_motor", { rocket_id: rid, mount_id: mnt.data.added.id, digest: motorDigest });
    expect(a.isError, a.text).toBe(false);
    expect(a.data.summary.has_motors).toBe(true);
    expect((await s.call("oprocket_list_flight_configs", { rocket_id: rid })).data.configs.length).toBe(1);
    const ok = await s.call("oprocket_run_simulation", { rocket_id: rid, random_seed: 1 });
    expect(ok.isError, ok.text).toBe(false);
    expect(ok.data.results.apogee.value).toBeGreaterThan(30);
  });

  it("saves to .ork and reopens it identically; never overwrites without consent", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oprocket-mcp-save-"));
    const file = path.join(dir, "mine.ork");
    const sv = await s.call("oprocket_save_rocket", { rocket_id: id, path: file });
    expect(sv.isError, sv.text).toBe(false);
    expect(fs.statSync(file).size).toBeGreaterThan(500);
    const dup = await s.call("oprocket_save_rocket", { rocket_id: id, path: file });
    expect(dup.isError).toBe(true);
    expect(dup.text).toMatch(/overwrite=true/);
    const ok2 = await s.call("oprocket_save_rocket", { rocket_id: id, overwrite: true });
    expect(ok2.isError, ok2.text).toBe(false);
    const re = await s.call("oprocket_open_rocket", { path: file });
    expect(re.isError, re.text).toBe(false);
    expect(re.data.name).toBe("MCP test rocket");
    expect(re.data.summary.length.value).toBeCloseTo(0.32, 3);
    const ex = await s.call("oprocket_save_rocket", { rocket_id: id, path: path.join(REPO, "examples", "should-not-exist.ork") });
    expect(ex.isError).toBe(true);
    expect(ex.text).toMatch(/Refusing to write into the bundled examples/);
    expect(fs.existsSync(path.join(REPO, "examples", "should-not-exist.ork"))).toBe(false);
  });
});

describe("error handling: actionable messages, server never crashes", () => {
  it("unknown rocket id lists the open rockets", async () => {
    const r = await s.call("oprocket_get_rocket", { rocket_id: "doc-999" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Unknown rocket_id 'doc-999'/);
    expect(r.text).toMatch(/Open rockets|No rockets are open/);
  });

  it("missing file and bad extension", async () => {
    const r = await s.call("oprocket_open_rocket", { path: "C:/definitely/not/here.ork" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/File not found.*oprocket_list_examples/s);
  });

  it("unknown component / simulation ids", async () => {
    const id = await openExample();
    const c = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: "flux capacitor" });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/No component matches.*Components in this rocket.*oprocket_get_rocket/s);
    const sim = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: "Simulation 99" });
    expect(sim.isError).toBe(true);
    expect(sim.text).toMatch(/No simulation matches.*Simulations:/s);
    const amb = await s.call("oprocket_run_simulation", { rocket_id: id });
    expect(amb.isError).toBe(true);
    expect(amb.text).toMatch(/simulation_id is required because the rocket has 5 simulations/);
    const v = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: "1", variables: ["flux"] });
    expect(v.isError).toBe(true);
    expect(v.text).toMatch(/Unknown variable 'flux'. Available variables: time, altitude/);
  });

  it("invalid property / unit / parent / enum values", async () => {
    const id = await openExample();
    const a = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Nose cone", properties: { foo: 1 } });
    expect(a.isError).toBe(true);
    expect(a.text).toMatch(/Unknown property 'foo' on NoseCone.*Editable properties:.*shapeType/s);
    const b = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Nose cone", properties: { length: "10 parsecs" } });
    expect(b.isError).toBe(true);
    expect(b.text).toMatch(/Unknown unit "parsecs"/);
    const c = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Nose cone", properties: { shapeType: "CUBE" } });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/Valid values: CONICAL, OGIVE/);
    const d = await s.call("oprocket_add_component", { rocket_id: id, type: "TrapezoidFinSet", parent_id: "Nose cone" });
    expect(d.isError).toBe(true);
    expect(d.text).toMatch(/TrapezoidFinSet cannot be added to NoseCone.*can only go inside BodyTube.*Valid parents in this rocket: BodyTube/s);
    const e = await s.call("oprocket_add_component", { rocket_id: id, type: "AxialStage", parent_id: "Body tube" });
    expect(e.isError).toBe(true);
    const f = await s.call("oprocket_remove_component", { rocket_id: id, component_id: (await s.call("oprocket_get_rocket", { rocket_id: id })).data.tree.id });
    expect(f.isError).toBe(true);
    expect(f.text).toMatch(/rocket root cannot be removed/);
    const g = await s.call("oprocket_edit_component", { rocket_id: id, component_id: "Nose cone", properties: {} });
    expect(g.isError).toBe(true);
    expect(g.text).toMatch(/'properties' is empty/);
    // nothing above changed the design
    const st = await s.call("oprocket_stability", { rocket_id: id });
    expect(st.data.margin_calibers.launch).toBeCloseTo(2.398, 2);
  });

  it("motor errors: unknown digest, non-mount, wrong unit", async () => {
    const id = await openExample();
    const m = await s.call("oprocket_get_motor", { digest: "0".repeat(32) });
    expect(m.isError).toBe(true);
    expect(m.text).toMatch(/No motor with digest.*oprocket_find_motors/s);
    const a = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: "Nose cone", digest: "c8743ef3fa99e14a89885cbe0ead47b2" });
    expect(a.isError).toBe(true);
    expect(a.text).toMatch(/cannot hold a motor.*BodyTube\/InnerTube|cannot hold a motor.*Inner Tube/s);
    const q = await s.call("oprocket_find_motors", { diameter: "24 kg" });
    expect(q.isError).toBe(true);
    expect(q.text).toMatch(/diameter:.*must be a length/);
    const none = await s.call("oprocket_find_motors", { diameter: 24, query: "C6" });
    expect(none.isError).toBe(false);
    expect(none.text).toMatch(/bare numbers are metres, write "24 mm"/);
    const o = await s.call("oprocket_set_simulation_options", { rocket_id: id, simulation_id: "1", options: { windSpeedAverage: "fast" } });
    expect(o.isError).toBe(true);
    expect(o.text).toMatch(/Cannot parse "fast"/);
  });

  it("schema violations are reported as tool errors, and the server keeps working", async () => {
    const r = await s.call("oprocket_find_motors", { limit: 9999 });
    expect(r.isError).toBe(true);
    expect(r.text.toLowerCase()).toMatch(/limit|too big|<=/);
    const r2 = await s.call("oprocket_add_component", { rocket_id: "doc-1", type: "Warp drive" });
    expect(r2.isError).toBe(true);
    const ok = await s.call("oprocket_list_open_rockets");
    expect(ok.isError).toBe(false);
  });
});
