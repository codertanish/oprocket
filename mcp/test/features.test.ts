import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startSession, type Session } from "./helpers.js";

let s: Session;
beforeAll(async () => {
  s = await startSession();
});
afterAll(async () => {
  await s?.close();
});

const NEW_TOOLS = [
  "oprocket_list_presets", "oprocket_apply_preset", "oprocket_clear_preset",
  "oprocket_get_fin_points", "oprocket_convert_fin_to_freeform", "oprocket_set_fin_points",
  "oprocket_set_stage_separation", "oprocket_set_motor_ignition",
];

/** nose + body + trapezoid fins + a C6 in an inner tube; returns ids */
async function rocket() {
  const r = await s.call("oprocket_new_rocket", { name: "Features" });
  const id = r.data.rocket_id as string;
  const add = async (type: string, properties: Record<string, unknown>, parent_id?: string) => {
    const a = await s.call("oprocket_add_component", { rocket_id: id, type, properties, ...(parent_id ? { parent_id } : {}) });
    expect(a.isError, a.text).toBe(false);
    return a.data.added.id as string;
  };
  const nose = await add("NoseCone", { shapeType: "OGIVE", length: "100 mm", aftRadius: "12.4 mm" });
  const body = await add("BodyTube", { length: "300 mm", outerDiameter: "24.8 mm" });
  const fins = await add("TrapezoidFinSet", { finCount: 3, rootChord: "60 mm", tipChord: "30 mm", height: "40 mm", sweep: "20 mm" }, body);
  const mount = await add("InnerTube", { outerDiameter: "19 mm", innerDiameter: "18.2 mm", length: "70 mm" }, body);
  const m = await s.call("oprocket_find_motors", { query: "C6", diameter: "18 mm", limit: 1 });
  const digest = m.data.motors[0].digest as string;
  const a = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mount, digest, delay: "5 s" });
  expect(a.isError, a.text).toBe(false);
  return { id, nose, body, fins, mount, digest };
}

describe("new tools are registered", () => {
  it("lists them with annotations", async () => {
    const { tools } = await s.client.listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const n of NEW_TOOLS) expect(by[n], n).toBeTruthy();
    expect(by.oprocket_list_presets.annotations!.readOnlyHint).toBe(true);
    expect(by.oprocket_get_fin_points.annotations!.readOnlyHint).toBe(true);
    expect(by.oprocket_apply_preset.annotations!.readOnlyHint).toBe(false);
  });
});

describe("instances, clusters and comments through oprocket_edit_component", () => {
  it("instanceCount repeats a launch lug, shows in the tree and changes mass", async () => {
    const { id, body } = await rocket();
    const lug = await s.call("oprocket_add_component", { rocket_id: id, type: "LaunchLug", parent_id: body, properties: { length: "40 mm", outerDiameter: "10 mm", instanceSeparation: "100 mm" } });
    expect(lug.isError, lug.text).toBe(false);
    const lugId = lug.data.added.id;
    const mass1 = (await s.call("oprocket_get_rocket", { rocket_id: id })).data.summary.mass.launch.value as number;
    const e = await s.call("oprocket_edit_component", { rocket_id: id, component_id: lugId, properties: { instanceCount: 4 } });
    expect(e.isError, e.text).toBe(false);
    expect(e.data.changes[0].property).toBe("instanceCount");
    const g = await s.call("oprocket_get_rocket", { rocket_id: id });
    expect(g.text).toMatch(/×4 instances/);
    const mass2 = g.data.summary.mass.launch.value;
    expect(mass2).toBeGreaterThan(mass1);
    const bad = await s.call("oprocket_edit_component", { rocket_id: id, component_id: lugId, properties: { instanceCount: 0 } });
    expect(bad.isError).toBe(true);
  });

  it("cluster and comment are editable properties", async () => {
    const { id, mount, body } = await rocket();
    const one = (await s.call("oprocket_get_rocket", { rocket_id: id })).data.summary.mass.launch.value;
    const e = await s.call("oprocket_edit_component", { rocket_id: id, component_id: mount, properties: { cluster: "3-ring" } });
    expect(e.isError, e.text).toBe(false);
    expect((await s.call("oprocket_get_rocket", { rocket_id: id })).text).toMatch(/×3 instances/);
    expect((await s.call("oprocket_get_rocket", { rocket_id: id })).data.summary.mass.launch.value).toBeGreaterThan(one);
    const bad = await s.call("oprocket_edit_component", { rocket_id: id, component_id: mount, properties: { cluster: "17-ring" } });
    expect(bad.isError).toBe(true);
    const c = await s.call("oprocket_edit_component", { rocket_id: id, component_id: body, properties: { comment: "Epoxy fillets\nsecond line" } });
    expect(c.isError, c.text).toBe(false);
    const props = await s.call("oprocket_get_component_properties", { rocket_id: id, component_id: body });
    expect(JSON.stringify(props.data)).toMatch(/Epoxy fillets/);
  });
});

describe("catalogue parts (presets)", () => {
  it("lists, applies by part number and clears a body-tube preset", async () => {
    const { id, body } = await rocket();
    const l = await s.call("oprocket_list_presets", { rocket_id: id, component_id: body, query: "BT-60", manufacturer: "Estes", limit: 5 });
    expect(l.isError, l.text).toBe(false);
    expect(l.data.preset_type).toBe("BODY_TUBE");
    expect(l.data.presets.length).toBeGreaterThan(0);
    const first = l.data.presets[0];
    expect(first.preset_id).toMatch(/^[0-9a-f]{32}$/);
    expect(first.properties.outerDiameter.value).toBeCloseTo(0.0415798, 6);
    expect(l.text).toContain(first.part_no);

    const a = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body, preset_id: first.preset_id });
    expect(a.isError, a.text).toBe(false);
    expect(a.data.preset.part_no).toBe(first.part_no);
    expect(a.data.changes.some((c: any) => c.property === "outerRadius")).toBe(true);
    const radius = a.data.changes.find((c: any) => c.property === "outerRadius").after;
    expect(radius).toBeCloseTo(first.properties.outerDiameter.value / 2, 9);
    expect(JSON.stringify(a.data.tree)).toMatch(/BT-60/); // compact tree names the part

    const c = await s.call("oprocket_clear_preset", { rocket_id: id, component_id: body });
    expect(c.isError, c.text).toBe(false);
    expect(c.data.preset).toBeNull();
    const l2 = await s.call("oprocket_list_presets", { rocket_id: id, component_id: body, limit: 1 });
    expect(l2.data.current).toBeNull();

    const b = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body, part_no: first.part_no, manufacturer: "Estes" });
    expect(b.isError, b.text).toBe(false);
    expect(b.data.preset.preset_id).toBe(first.preset_id);
  });

  it("explains bad requests", async () => {
    const { id, body, fins } = await rocket();
    const none = await s.call("oprocket_list_presets", { rocket_id: id, component_id: fins });
    expect(none.isError).toBe(true);
    expect(none.text).toMatch(/no presets/i);
    const amb = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body, part_no: "BT-" });
    expect(amb.isError).toBe(true);
    expect(amb.text).toMatch(/ambiguous/i);
    const missing = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body, part_no: "no-such-part-123" });
    expect(missing.isError).toBe(true);
    const nothing = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body });
    expect(nothing.isError).toBe(true);
    const wrong = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: body, preset_id: "0123456789abcdef0123456789abcdef" });
    expect(wrong.isError).toBe(true);
  });

  it("nose cone presets apply too", async () => {
    const { id, nose } = await rocket();
    const l = await s.call("oprocket_list_presets", { rocket_id: id, component_id: nose, manufacturer: "Estes", limit: 3 });
    expect(l.data.presets.length).toBe(3);
    const p = l.data.presets[0];
    const a = await s.call("oprocket_apply_preset", { rocket_id: id, component_id: nose, preset_id: p.preset_id });
    expect(a.isError, a.text).toBe(false);
    const ch = a.data.changes.find((c: any) => c.property === "length");
    expect(ch.after).toBeCloseTo(p.properties.length.value, 9);
  });
});

describe("freeform fins", () => {
  it("convert, read, edit, reject bad outlines", async () => {
    const { id, fins } = await rocket();
    const g = await s.call("oprocket_get_fin_points", { rocket_id: id, component_id: fins });
    expect(g.data.freeform).toBe(false);
    expect(g.data.points.length).toBe(4);
    const early = await s.call("oprocket_set_fin_points", { rocket_id: id, component_id: fins, points: [[0, 0], [0.02, 0.05], [0.06, 0]] });
    expect(early.isError).toBe(true);
    expect(early.text).toMatch(/convert/i);
    const cv = await s.call("oprocket_convert_fin_to_freeform", { rocket_id: id, component_id: fins });
    expect(cv.isError, cv.text).toBe(false);
    const fid = cv.data.component_id as string;
    const stab0 = (await s.call("oprocket_stability", { rocket_id: id })).data.margin_calibers.launch;
    const set = await s.call("oprocket_set_fin_points", { rocket_id: id, component_id: fid, points: [[0, 0], ["10 mm", "70 mm"], ["80 mm", "70 mm"], ["90 mm", 0]] });
    expect(set.isError, set.text).toBe(false);
    expect(set.data.points[1].y.value).toBeCloseTo(0.07, 9);
    expect(set.data.points[3].x.value).toBeCloseTo(0.09, 9);
    const stab1 = (await s.call("oprocket_stability", { rocket_id: id })).data.margin_calibers.launch;
    expect(stab1).not.toBe(stab0);
    const bad = await s.call("oprocket_set_fin_points", { rocket_id: id, component_id: fid, points: [[0, 0], [0.1, 0.05], [0, 0.05], [0.1, 0]] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/intersect/i);
    const again = await s.call("oprocket_get_fin_points", { rocket_id: id, component_id: fid });
    expect(again.data.points[1].y.value).toBeCloseTo(0.07, 9); // unchanged by the rejected edit
    expect((await s.call("oprocket_stability", { rocket_id: id })).data.margin_calibers.launch).toBeCloseTo(stab1, 12);
  });
});

describe("staging and ignition", () => {
  it("ignition: assign with ignition, then change it without losing the motor", async () => {
    const { id, mount, digest } = await rocket();
    const a = await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mount, digest, delay: "5 s", ignition_event: "LAUNCH", ignition_delay: "0.5 s" });
    expect(a.isError, a.text).toBe(false);
    let cfg = (await s.call("oprocket_list_flight_configs", { rocket_id: id })).data.configs.find((c: any) => c.has_motors);
    expect(cfg.motors[0]).toMatchObject({ motor: "C6", delay_s: 5, ignition_event: "LAUNCH", ignition_delay_s: 0.5 });
    const i = await s.call("oprocket_set_motor_ignition", { rocket_id: id, mount_id: mount, event: "burnout", delay: 1 });
    expect(i.isError, i.text).toBe(false);
    expect(i.data.ignition).toMatchObject({ motor: "C6", event: "BURNOUT", delay_s: 1 });
    cfg = (await s.call("oprocket_list_flight_configs", { rocket_id: id })).data.configs.find((c: any) => c.has_motors);
    expect(cfg.motors[0]).toMatchObject({ motor: "C6", delay_s: 5, ignition_event: "BURNOUT", ignition_delay_s: 1 });
    const bad = await s.call("oprocket_set_motor_ignition", { rocket_id: id, mount_id: mount, event: "SOMETIME" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/AUTOMATIC/);
    const none = await s.call("oprocket_set_motor_ignition", { rocket_id: id, mount_id: mount });
    expect(none.isError).toBe(true);
    // re-assigning keeps the chosen ignition
    await s.call("oprocket_assign_motor", { rocket_id: id, mount_id: mount, digest, delay: "7 s" });
    cfg = (await s.call("oprocket_list_flight_configs", { rocket_id: id })).data.configs.find((c: any) => c.has_motors);
    expect(cfg.motors[0]).toMatchObject({ delay_s: 7, ignition_event: "BURNOUT", ignition_delay_s: 1 });
  });

  it("stage separation of the two-stage example is listed, editable and changes the flight", async () => {
    const o = await s.call("oprocket_open_rocket", { path: "Two stage high power rocket" });
    expect(o.isError, o.text).toBe(false);
    const id = o.data.rocket_id as string;
    const cfgs = await s.call("oprocket_list_flight_configs", { rocket_id: id });
    const cfg = cfgs.data.configs[0];
    expect(cfg.stage_separations.length).toBe(1);
    expect(cfg.stage_separations[0]).toMatchObject({ stage_name: "Booster", stage_number: 1, event: "BURNOUT", delay_s: 0 });
    expect(cfgs.text).toMatch(/Booster: BURNOUT/);

    const sims = await s.call("oprocket_list_simulations", { rocket_id: id });
    const sim = sims.data.simulations[0].id;
    const run = async () => {
      const r = await s.call("oprocket_run_simulation", { rocket_id: id, simulation_id: sim, random_seed: 12345, options: { windTurbulenceIntensity: 0 } });
      expect(r.isError, r.text).toBe(false);
      return r.data.results.apogee.value as number;
    };
    const base = await run();
    const set = await s.call("oprocket_set_stage_separation", { rocket_id: id, stage_id: "Booster", event: "burnout", delay: "2 s" });
    expect(set.isError, set.text).toBe(false);
    expect(set.data.separation).toMatchObject({ stage_name: "Booster", event: "BURNOUT", delay_s: 2 });
    const later = await run();
    expect(Math.abs(later - base)).toBeGreaterThan(5);
    const alt = await s.call("oprocket_set_stage_separation", { rocket_id: id, stage_id: "Booster", event: "ALTITUDE_ASCENDING", altitude: "400 ft", delay: 0 });
    expect(alt.isError, alt.text).toBe(false);
    expect(alt.data.separation.altitude.value).toBeCloseTo(121.92, 6);
    const bad = await s.call("oprocket_set_stage_separation", { rocket_id: id, stage_id: "Booster", event: "SOMETIME" });
    expect(bad.isError).toBe(true);
    const empty = await s.call("oprocket_set_stage_separation", { rocket_id: id, stage_id: "Booster" });
    expect(empty.isError).toBe(true);
    const nonStage = await s.call("oprocket_set_stage_separation", { rocket_id: id, stage_id: "Sustainer Motor Mount", event: "BURNOUT" });
    expect(nonStage.isError).toBe(true);
    const back = await s.call("oprocket_list_flight_configs", { rocket_id: id });
    expect(back.data.configs[0].stage_separations[0]).toMatchObject({ event: "ALTITUDE_ASCENDING" });
    // the second flight configuration is untouched
    expect(back.data.configs[1].stage_separations[0].event).toBe("UPPER_IGNITION");
  });
});
