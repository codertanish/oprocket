import fs from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import type { Call } from "../engine.js";
import { EngineUnavailableError } from "../engine.js";
import { ToolError } from "../errors.js";
import {
  DEGREE_OPTIONS,
  findNode,
  propText,
  propValue,
  quantityOf,
  resolveComponent,
  type EngineProp,
  type Node,
  type StabilityResult,
} from "../model.js";
import { nearlyEqual, planEdits, type PlannedEdit } from "../props.js";
import { fetchConfigs, fetchRocket, isInsideExamples, examplesDir, assertPathAllowed } from "../rocket.js";
import {
  DEFAULT_VARIABLES,
  formatResults,
  summaryData as flightSummaryData,
  type FlightSummary,
  type SimBrief,
  type SimResults,
} from "../results.js";
import { describe, num, q, type Kind } from "../units.js";
import { mdTable, ok } from "../util.js";
import type { Define } from "./define.js";

const rocketId = z.string().min(1).describe("Rocket id from oprocket_new_rocket / oprocket_open_rocket (e.g. 'doc-1').");
const simRef = z
  .string()
  .min(1)
  .describe("Simulation id from oprocket_list_simulations (e.g. 'sim-fa212714'); its exact name (\"Simulation 1\") or 1-based position (\"1\") also work.");

const optionValue = z.union([z.number(), z.string(), z.boolean()]);
const optionsSchema = z
  .record(z.string(), optionValue)
  .describe(
    "Simulation options, name -> value. Numbers are SI (m, m/s, rad, s, K, Pa) unless given as strings with units (\"10 mph\", \"3 m\", \"5 deg\", \"20 C\"); launchLatitude/launchLongitude are DEGREES. " +
      "Common: launchRodLength, launchRodAngle (from vertical), launchRodDirection, launchIntoWind (bool), windSpeedAverage, windSpeedDeviation, windTurbulenceIntensity (0-1), windDirection, launchAltitude, launchTemperature, launchPressure, timeStep, maxSimulationTime, randomSeed (integer: FIX it for reproducible wind). Names are case-insensitive; see oprocket_set_simulation_options for the full list."
  );

const variablesSchema = z
  .array(z.string())
  .max(20)
  .optional()
  .describe(
    `Trajectory columns, by key (default: ${DEFAULT_VARIABLES.join(", ")}). Other keys: total_velocity, vertical_orientation_zenith, angle_of_attack, drag_coefficient, drag_force, air_density, cg_location, cp_location, mass, lateral_distance, position_east_of_launch, wind_velocity, reynolds_number, ... (unknown keys error with the full list).`
  );

async function listSims(call: Call, docId: string): Promise<SimBrief[]> {
  return (await call<{ simulations: SimBrief[] }>("sim.list", { docId })).simulations;
}

function resolveSim(sims: SimBrief[], ref: string | undefined): SimBrief {
  if (sims.length === 0) {
    throw new ToolError("This rocket has no simulations. Create one with oprocket_create_simulation (a motor must be assigned first).");
  }
  if (ref === undefined) {
    if (sims.length === 1) return sims[0];
    throw new ToolError(`simulation_id is required because the rocket has ${sims.length} simulations: ${sims.map((s, i) => `${i + 1}. ${s.id} "${s.name}"`).join("; ")}.`);
  }
  const r = ref.trim();
  const exact = sims.find((s) => s.id === r);
  if (exact) return exact;
  const byName = sims.filter((s) => s.name.toLowerCase() === r.toLowerCase());
  if (byName.length === 1) return byName[0];
  if (/^\d+$/.test(r) && Number(r) >= 1 && Number(r) <= sims.length) return sims[Number(r) - 1];
  const pre = sims.filter((s) => s.id.startsWith(r));
  if (pre.length === 1 && r.length >= 4) return pre[0];
  throw new ToolError(`No simulation matches '${ref}'. Simulations: ${sims.map((s, i) => `${i + 1}. ${s.id} "${s.name}"`).join("; ")}.`);
}

async function getOptions(call: Call, docId: string, simId: string) {
  return call<{ options: Record<string, unknown>; schema: EngineProp[] }>("sim.getOptions", { docId, simId });
}

function optionsTable(options: Record<string, unknown>, schema: EngineProp[]): string {
  return mdTable(
    ["option", "value", "notes"],
    schema.map((p) => {
      const kind = quantityOf(p);
      const v = options[p.name];
      const text = DEGREE_OPTIONS.has(p.name) && typeof v === "number" ? `${num(v)}°` : propText({ ...p, value: v as never });
      return [p.name, text, p.options ? `one of ${p.options.join("|")}` : kind ? `${kind}` : p.kind];
    })
  );
}

function optionsData(options: Record<string, unknown>, schema: EngineProp[]) {
  const out: Record<string, unknown> = {};
  for (const p of schema) {
    const v = options[p.name];
    out[p.name] = DEGREE_OPTIONS.has(p.name) ? { value: v, unit: "deg" } : propValue({ ...p, value: v as never });
  }
  return out;
}

async function checkHasMotors(call: Call, docId: string, sim: SimBrief): Promise<void> {
  const configs = await fetchConfigs(call, docId);
  const cfg = configs.find((c) => c.id === sim.configId);
  if (!cfg) {
    throw new ToolError(
      `Simulation "${sim.name}" refers to flight configuration ${sim.configId}, which no longer exists. ` +
        `Pick one from oprocket_list_flight_configs and bind the simulation with oprocket_set_simulation_options (config_id).`
    );
  }
  if (!cfg.hasMotors) {
    throw new ToolError(
      `Simulation "${sim.name}" uses flight configuration ${cfg.name || cfg.id}, which has no motor, so the rocket cannot fly. ` +
        `Find one with oprocket_find_motors and assign it with oprocket_assign_motor (config_id=${cfg.id}).`
    );
  }
}

async function applyOptionEdits(call: Call, docId: string, simId: string, given: Record<string, unknown>) {
  const { schema, options } = await getOptions(call, docId, simId);
  const plans = planEdits(schema, given, "simulation options");
  const res = await call<{ options: Record<string, unknown>; simulation: SimBrief }>("sim.setOptions", {
    docId,
    simId,
    options: Object.fromEntries(plans.map((p) => [p.name, p.value])),
  });
  const changes = plans.map((p) => ({
    option: p.name,
    before: options[p.name],
    after: res.options[p.name],
    note: p.note,
    adjusted: !nearlyEqual(res.options[p.name], p.value),
    prop: schema.find((s) => s.name === p.name)!,
  }));
  return { schema, before: options, after: res.options, changes };
}

function changeLine(c: { option: string; before: unknown; after: unknown; prop: EngineProp; note?: string; adjusted: boolean }): string {
  const fmt = (v: unknown) => {
    if (DEGREE_OPTIONS.has(c.option) && typeof v === "number") return `${num(v)}°`;
    return propText({ ...c.prop, value: v as never });
  };
  return `- ${c.option}: ${fmt(c.before)} -> ${fmt(c.after)}${c.adjusted ? "  [adjusted by OpenRocket]" : ""}${c.note ? `  (${c.note})` : ""}`;
}

async function fetchResults(call: Call, method: "sim.run" | "sim.results", docId: string, simId: string): Promise<SimResults> {
  // all variables, so any column can be selected locally and unknown names can be reported precisely
  const params = { docId, simId, maxPoints: 1500 };
  if (method === "sim.run") {
    // run without series, then fetch the series once (keeps the run call cheap and the result code path single)
    const run = await call<SimResults>("sim.run", { ...params, series: false });
    const full = await call<SimResults>("sim.results", params);
    return { ...full, computeMillis: run.computeMillis };
  }
  return call<SimResults>("sim.results", params);
}

export function registerSimulationTools(define: Define): void {
  define(
    "oprocket_list_simulations",
    {
      title: "List simulations",
      description: "List the simulations stored in a rocket (id, name, flight configuration, status and, when already run, apogee / max velocity). Files from OpenRocket usually contain ready-made simulations.",
      inputSchema: z.strictObject({ rocket_id: rocketId }),
      readOnly: true,
    },
    async ({ rocket_id }, call) => {
      const sims = await listSims(call, rocket_id);
      const text = sims.length
        ? mdTable(
            ["#", "simulation_id", "name", "config", "status", "apogee m", "max vel m/s"],
            sims.map((s, i) => [i + 1, s.id, s.name, s.configName, s.status, s.summary?.maxAltitude, s.summary?.maxVelocity])
          ) + "\n\nStatus LOADED/UPTODATE = results exist; NOT_SIMULATED = never run; OUTDATED = design changed since the last run (re-run it)."
        : "No simulations yet. Create one with oprocket_create_simulation.";
      return ok(text, {
        rocket_id,
        simulations: sims.map((s, i) => ({
          index: i + 1,
          id: s.id,
          name: s.name,
          status: s.status,
          config_id: s.configId,
          config_name: s.configName,
          results: s.summary ? flightSummaryData(s.summary) : null,
        })),
      });
    }
  );

  define(
    "oprocket_create_simulation",
    {
      title: "Create simulation",
      description: `Create a new simulation (launch conditions + flight configuration) for the rocket. It starts with OpenRocket's default conditions (1 m launch rod, 2 m/s average wind...). Optionally set options right away (same format as oprocket_set_simulation_options) and choose which motor configuration to fly (config_id; default: the selected one).

A motor must be assigned (oprocket_assign_motor) before the simulation can run. Then call oprocket_run_simulation.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        name: z.string().min(1).max(120).optional().describe("Simulation name (default 'Simulation N')."),
        config_id: z.string().min(1).optional().describe("Flight configuration id (oprocket_list_flight_configs). Default: selected configuration."),
        options: optionsSchema.optional(),
      }),
    },
    async ({ rocket_id, name, config_id, options }, call) => {
      const brief = await call<SimBrief>("sim.create", { docId: rocket_id, ...(name ? { name } : {}), ...(config_id ? { configId: config_id } : {}) });
      let changesText = "";
      try {
        if (options && Object.keys(options).length) {
          const r = await applyOptionEdits(call, rocket_id, brief.id, options);
          changesText = "\nOptions set:\n" + r.changes.map(changeLine).join("\n");
        }
      } catch (e) {
        await call("sim.delete", { docId: rocket_id, simId: brief.id }).catch(() => undefined);
        throw e;
      }
      const { options: opts, schema } = await getOptions(call, rocket_id, brief.id);
      const knownCfgs = await fetchConfigs(call, rocket_id);
      const boundCfg = knownCfgs.find((c) => c.id === brief.configId);
      const cfgWarn =
        boundCfg && !boundCfg.hasMotors
          ? `\nWARNING: no motor is assigned to flight configuration ${boundCfg.name || boundCfg.id} yet, so this simulation cannot run. Assign one with oprocket_assign_motor (config_id=${boundCfg.id}); the simulation picks it up automatically.`
          : "";
      return ok(
        `Created simulation ${brief.id} "${brief.name}" (configuration ${brief.configName || brief.configId}).${cfgWarn}${changesText}\n\nLaunch conditions:\n${optionsTable(opts, schema)}\n\nRun it with oprocket_run_simulation.`,
        { rocket_id, simulation: { id: brief.id, name: brief.name, config_id: brief.configId, config_name: brief.configName }, options: optionsData(opts, schema) }
      );
    }
  );

  define(
    "oprocket_set_simulation_options",
    {
      title: "Set simulation options",
      description: `Change launch conditions / solver settings of a simulation, rename it, or switch its flight configuration. With no changes given it just lists the current options.

Options (SI unless a string with units is given): launchRodLength (m), launchRodAngle (rad from vertical), launchRodDirection (rad), launchIntoWind, windSpeedAverage (m/s), windSpeedDeviation (m/s), windTurbulenceIntensity (0-1), windDirection (rad), launchAltitude (m), launchLatitude/launchLongitude (DEGREES), iSAAtmosphere, launchTemperature (K), launchPressure (Pa), timeStep (s), maxSimulationTime (s), maximumStepAngle (rad), randomSeed (int), geodeticComputation, windModelType.
Wind uses a seeded random model: set randomSeed to make runs reproducible.

Examples: {"windSpeedAverage":"10 mph","launchRodLength":"1.5 m","launchRodAngle":"5 deg","randomSeed":42}.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        simulation_id: simRef,
        options: optionsSchema.optional(),
        name: z.string().min(1).max(120).optional().describe("New simulation name."),
        config_id: z.string().min(1).optional().describe("Fly a different flight configuration."),
      }),
      idempotent: true,
    },
    async ({ rocket_id, simulation_id, options, name, config_id }, call) => {
      const sim = resolveSim(await listSims(call, rocket_id), simulation_id);
      let changeText = "";
      let changes: unknown[] = [];
      if (options && Object.keys(options).length) {
        const r = await applyOptionEdits(call, rocket_id, sim.id, options);
        changeText = "Changed:\n" + r.changes.map(changeLine).join("\n") + "\n\n";
        changes = r.changes.map((c) => ({ option: c.option, before: c.before, after: c.after, note: c.note ?? null, adjusted: c.adjusted }));
      }
      if (name || config_id) {
        await call("sim.setOptions", { docId: rocket_id, simId: sim.id, ...(name ? { name } : {}), ...(config_id ? { configId: config_id } : {}) });
        changeText += `${name ? `Renamed to "${name}". ` : ""}${config_id ? `Configuration set to ${config_id}. ` : ""}\n\n`;
      }
      const { options: opts, schema } = await getOptions(call, rocket_id, sim.id);
      return ok(`${changeText}Options of ${sim.id} "${name ?? sim.name}":\n${optionsTable(opts, schema)}`, {
        rocket_id,
        simulation_id: sim.id,
        changes,
        options: optionsData(opts, schema),
      });
    }
  );

  define(
    "oprocket_delete_simulation",
    {
      title: "Delete simulation",
      description: "Delete a simulation and its results from the rocket document. Does not touch the rocket design.",
      inputSchema: z.strictObject({ rocket_id: rocketId, simulation_id: simRef }),
      destructive: true,
    },
    async ({ rocket_id, simulation_id }, call) => {
      const sim = resolveSim(await listSims(call, rocket_id), simulation_id);
      const { simulations } = await call<{ simulations: SimBrief[] }>("sim.delete", { docId: rocket_id, simId: sim.id });
      return ok(`Deleted simulation ${sim.id} "${sim.name}". ${simulations.length} simulation(s) remain.`, {
        rocket_id,
        deleted: sim.id,
        remaining: simulations.map((s) => ({ id: s.id, name: s.name })),
      });
    }
  );

  const resultInput = {
    variables: variablesSchema,
    max_rows: z.number().int().min(2).max(200).default(25).describe("Rows in the down-sampled trajectory table (default 25). Event times (burnout, apogee, deployment, ground hit) are always included."),
    branch: z.number().int().min(0).default(0).describe("Flight branch index for staged rockets (0 = main/sustainer)."),
  };

  define(
    "oprocket_run_simulation",
    {
      title: "Run simulation",
      description: `Run an OpenRocket 6-DOF flight simulation (the real OpenRocket core, RK4 integration) and return:
1. headline results - apogee, max velocity/acceleration/Mach, time to apogee, velocity off the launch rod, deployment and ground-hit velocity, flight time;
2. flight events (ignition, lift-off, burnout, apogee, ejection, deployment, ground hit);
3. warnings (e.g. off-rail speed too low, unstable, landing too fast);
4. a down-sampled trajectory table (default 25 rows, chosen variables, rows at events labelled) so it fits in context. Request more columns with 'variables'.

You may pass 'options' (same as oprocket_set_simulation_options) to change launch conditions for this and later runs - they persist. Pass random_seed (e.g. 1) for reproducible results - wind turbulence is random otherwise. Requires a motor in the simulation's configuration. If simulation_id is omitted and the rocket has exactly one simulation it is used.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        simulation_id: simRef.optional(),
        options: optionsSchema.optional(),
        random_seed: z.number().int().optional().describe("Convenience for options.randomSeed: fixes the wind-turbulence seed so identical inputs give identical flights (recommended whenever you compare runs)."),
        ...resultInput,
      }),
    },
    async ({ rocket_id, simulation_id, options: opts0, random_seed, variables, max_rows, branch }, call) => {
      const sim = resolveSim(await listSims(call, rocket_id), simulation_id);
      let optText = "";
      const options = random_seed !== undefined ? { ...(opts0 ?? {}), randomSeed: random_seed } : opts0;
      if (options && Object.keys(options).length) {
        const r = await applyOptionEdits(call, rocket_id, sim.id, options);
        optText = "Options changed:\n" + r.changes.map(changeLine).join("\n") + "\n\n";
      }
      await checkHasMotors(call, rocket_id, sim);
      const res = await fetchResults(call, "sim.run", rocket_id, sim.id);
      const f = formatResults(res, {
        variables: variables?.length ? variables : DEFAULT_VARIABLES,
        maxRows: max_rows,
        branchIndex: branch,
        heading: `${optText}Simulation "${res.simulation.name}" (${sim.id}) finished in ${res.computeMillis ?? "?"} ms.`,
      });
      return ok(f.text, { rocket_id, ...f.data });
    }
  );

  define(
    "oprocket_get_simulation_results",
    {
      title: "Get simulation results",
      description: "Return the stored results of a simulation that has already run (same format as oprocket_run_simulation, without re-running): headline numbers, events, warnings and a down-sampled trajectory table with selectable variables. Use it to look at other variables or a finer table after a run. Fails with advice if the simulation has not been run.",
      inputSchema: z.strictObject({ rocket_id: rocketId, simulation_id: simRef.optional(), ...resultInput }),
      readOnly: true,
    },
    async ({ rocket_id, simulation_id, variables, max_rows, branch }, call) => {
      const sim = resolveSim(await listSims(call, rocket_id), simulation_id);
      const res = await fetchResults(call, "sim.results", rocket_id, sim.id);
      const f = formatResults(res, {
        variables: variables?.length ? variables : DEFAULT_VARIABLES,
        maxRows: max_rows,
        branchIndex: branch,
        heading: `Stored results of simulation "${res.simulation.name}" (${sim.id}), status ${res.simulation.status}.`,
      });
      return ok(f.text, { rocket_id, ...f.data });
    }
  );

  define(
    "oprocket_export_csv",
    {
      title: "Export simulation CSV",
      description: "Export the full time series of a simulated flight (all variables, SI units, main branch) to a CSV file for plotting elsewhere. The simulation must have been run. An existing file is only replaced when overwrite=true; the directory is created if needed.",
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        simulation_id: simRef.optional(),
        path: z.string().min(1).describe("Output .csv path (absolute recommended)."),
        overwrite: z.boolean().default(false).describe("Allow replacing an existing file."),
      }),
      destructive: true,
      idempotent: true,
    },
    async ({ rocket_id, simulation_id, path: p, overwrite }, call) => {
      const sim = resolveSim(await listSims(call, rocket_id), simulation_id);
      let target = path.resolve(p);
      if (!/\.csv$/i.test(target)) target += ".csv";
      if (isInsideExamples(target)) throw new ToolError(`Refusing to write into the bundled examples directory (${examplesDir()}).`);
      assertPathAllowed(target, "write");
      if (fs.existsSync(target) && !overwrite) throw new ToolError(`${target} already exists. Pass overwrite=true or choose another path.`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const res = await call<{ path: string }>("sim.exportCsv", { docId: rocket_id, simId: sim.id, path: target });
      const lines = fs.readFileSync(res.path, "utf8").split(/\r?\n/).filter((l) => l.length > 0);
      const header = lines.filter((l) => !l.startsWith("#")).at(0) ?? "";
      const dataRows = lines.filter((l) => !l.startsWith("#")).length - 1;
      return ok(`Exported simulation ${sim.id} "${sim.name}" to ${res.path}: ${dataRows} rows, ${header.split(",").length} columns.`, {
        rocket_id,
        simulation_id: sim.id,
        path: res.path,
        rows: dataRows,
        columns: header.split(",").length,
      });
    }
  );

  // ---------------------------------------------------------------------------------------------
  // Sweep
  // ---------------------------------------------------------------------------------------------
  define(
    "oprocket_sweep",
    {
      title: "Parameter sweep",
      description: `Run the same simulation over a list of values of ONE parameter and return a compact comparison table (apogee, max velocity, time to apogee, ground-hit velocity, static stability in calibers). Use it for "how does apogee change with wind speed 0..10 m/s?", "what fin span gives 1.5 calibers?", "which launch-rod angle...?".

The parameter is either a SIMULATION OPTION (omit component_id; e.g. parameter="windSpeedAverage") or a COMPONENT PROPERTY (pass component_id; e.g. parameter="height" for fin span, "length", "outerDiameter"). Give values explicitly (values=["0 m/s","5 mph",...] or numbers in SI) or a linear range {from,to,steps}. Max 30 points.

Safe by design: all values are validated before anything is changed; options are swept on a temporary copy of the simulation (your simulation and its stored results are untouched); a component property is restored to its original value afterwards (and verified). Wind noise is identical across points: pass random_seed (or set randomSeed beforehand) - the seed in use is reported.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        simulation_id: simRef.optional(),
        parameter: z.string().min(1).describe("Option name (e.g. 'windSpeedAverage', 'launchRodAngle') or, with component_id, a component property (e.g. 'height', 'rootChord', 'finCount', 'outerDiameter')."),
        component_id: z.string().min(1).optional().describe("Component whose property is swept. Omit to sweep a simulation option."),
        values: z.array(z.union([z.number(), z.string()])).min(1).max(30).optional().describe("Explicit values, SI numbers or strings with units. Provide this OR range."),
        range: z
          .strictObject({
            from: z.union([z.number(), z.string()]).describe("First value (SI number or string with unit)."),
            to: z.union([z.number(), z.string()]).describe("Last value."),
            steps: z.number().int().min(2).max(30).describe("Number of points including both ends."),
          })
          .optional()
          .describe("Linear range. Provide this OR values."),
        random_seed: z.number().int().optional().describe("Wind-turbulence seed used for every sweep point (applied to the temporary copy only; your simulation keeps its own seed). Default: the simulation's current seed."),
      }),
    },
    async ({ rocket_id, simulation_id, parameter, component_id, values, range, random_seed }, call) => {
      if ((values === undefined) === (range === undefined)) {
        throw new ToolError("Provide exactly one of 'values' (a list) or 'range' ({from,to,steps}).");
      }
      const sims = await listSims(call, rocket_id);
      const sim = resolveSim(sims, simulation_id);
      await checkHasMotors(call, rocket_id, sim);

      // --- resolve the parameter and validate every value up-front ------------------------------
      let propList: EngineProp[];
      let node: Node | undefined;
      if (component_id) {
        const r = await fetchRocket(call, rocket_id);
        node = resolveComponent(r.tree, component_id);
        propList = node.properties;
      } else {
        const o = await getOptions(call, rocket_id, sim.id);
        propList = o.schema;
      }
      const owner = node ? `${node.type} "${node.name}"` : "simulation options";
      const planOne = (raw: unknown): PlannedEdit => planEdits(propList, { [parameter]: raw }, owner)[0];
      let plans: PlannedEdit[];
      if (values) plans = values.map(planOne);
      else {
        const a = planOne(range!.from);
        const b = planOne(range!.to);
        if (typeof a.value !== "number" || typeof b.value !== "number") {
          throw new ToolError(`'range' needs a numeric parameter; '${a.name}' is ${a.prop.kind}. Use 'values' instead.`);
        }
        plans = Array.from({ length: range!.steps }, (_, i) => {
          const v = a.value as number + ((b.value as number - (a.value as number)) * i) / (range!.steps - 1);
          return { ...a, value: a.prop.kind === "int" ? Math.round(v) : v, requested: v / a.scale };
        });
      }
      const prop = plans[0].prop;
      const kind: Kind | undefined = quantityOf(prop);
      const showVal = (pl: PlannedEdit): string => {
        if (typeof pl.value !== "number") return String(pl.value);
        const v = pl.value / pl.scale;
        if (DEGREE_OPTIONS.has(prop.name)) return `${num(v)}°`;
        return kind ? describe(v, kind) : num(v, 6);
      };

      // --- run -------------------------------------------------------------------------------
      const originalValue = prop.value as number | string | boolean;
      const rows: {
        parameter_value: unknown;
        value_display: string;
        ok: boolean;
        error?: string;
        results?: FlightSummary;
        stability_calibers?: number;
        stability_burnout_calibers?: number;
      }[] = [];
      let temp: SimBrief | undefined;
      let restoredNote = "";
      let seed: unknown;
      try {
        temp = await call<SimBrief>("sim.create", { docId: rocket_id, name: "oprocket-sweep-temp", configId: sim.configId });
        const base = await getOptions(call, rocket_id, sim.id);
        const tmpOpts = await getOptions(call, rocket_id, temp.id);
        const writable = new Set(tmpOpts.schema.filter((p) => !p.readOnly).map((p) => p.name));
        await call("sim.setOptions", {
          docId: rocket_id,
          simId: temp.id,
          options: Object.fromEntries(Object.entries(base.options).filter(([k]) => writable.has(k))),
        });
        if (random_seed !== undefined && parameter !== "randomSeed") {
          await call("sim.setOptions", { docId: rocket_id, simId: temp.id, options: { randomSeed: random_seed } });
        }
        seed = random_seed !== undefined ? random_seed : base.options.randomSeed;
        for (const pl of plans) {
          const row: (typeof rows)[number] = { parameter_value: pl.requested, value_display: showVal(pl), ok: false };
          try {
            if (component_id) {
              await call("component.setProperties", { docId: rocket_id, id: node!.id, properties: { [pl.name]: pl.value } });
            } else {
              await call("sim.setOptions", { docId: rocket_id, simId: temp!.id, options: { [pl.name]: pl.value } });
            }
            const st = await call<StabilityResult>("stability.compute", { docId: rocket_id, configId: sim.configId });
            row.stability_calibers = st.marginCalibers;
            row.stability_burnout_calibers = st.marginCalibersBurnout;
            const run = await call<SimResults>("sim.run", { docId: rocket_id, simId: temp!.id, series: false });
            row.results = run.summary;
            row.ok = true;
          } catch (e) {
            if (e instanceof EngineUnavailableError) throw e;
            row.error = e instanceof Error ? e.message : String(e);
          }
          rows.push(row);
        }
      } finally {
        if (component_id && node) {
          try {
            await call("component.setProperties", { docId: rocket_id, id: node.id, properties: { [prop.name]: originalValue } });
            const after = await fetchRocket(call, rocket_id);
            const now = findNode(after.tree, node.id)?.properties.find((p) => p.name === prop.name)?.value;
            restoredNote = nearlyEqual(now, originalValue)
              ? `Restored ${prop.name} to its original value (${propText(prop)}).`
              : `WARNING: could not restore ${prop.name} exactly: original ${String(originalValue)}, now ${String(now)}. Re-set it with oprocket_edit_component.`;
          } catch (e) {
            restoredNote = `WARNING: failed to restore ${prop.name} to ${String(originalValue)} (${e instanceof Error ? e.message : String(e)}). Re-set it with oprocket_edit_component.`;
          }
        } else {
          restoredNote = "Options were swept on a temporary simulation copy; your simulation is unchanged.";
        }
        if (temp) await call("sim.delete", { docId: rocket_id, simId: temp.id }).catch(() => undefined);
      }

      const okRows = rows.filter((r) => r.ok && r.results);
      const best = okRows.reduce<(typeof rows)[number] | undefined>((b, r) => (!b || r.results!.maxAltitude > b.results!.maxAltitude ? r : b), undefined);
      const header = [prop.name, "apogee (m)", "max vel (m/s)", "t apogee (s)", "ground hit (m/s)", "stability (cal)"];
      const table = mdTable(
        header,
        rows.map((r) =>
          r.ok
            ? [r.value_display, r.results!.maxAltitude, r.results!.maxVelocity, r.results!.timeToApogee, r.results!.groundHitVelocity, r.stability_calibers]
            : [r.value_display, `ERROR: ${r.error}`, "", "", "", ""]
        )
      );
      const text =
        `Sweep of ${component_id ? `${prop.name} of ${owner}` : `simulation option ${prop.name}`} over ${rows.length} value(s), simulation ${sim.id} "${sim.name}" (config ${sim.configName}), randomSeed ${String(seed)}.\n\n` +
        `${table}\n\n` +
        (best ? `Highest apogee: ${num(best.results!.maxAltitude)} m at ${best.value_display}.\n` : "") +
        `${restoredNote}`;
      return ok(text, {
        rocket_id,
        simulation_id: sim.id,
        parameter: prop.name,
        target: component_id ? { component_id: node!.id, component: owner } : { simulation_option: true },
        random_seed: seed ?? null,
        points: rows.map((r) => ({
          value: r.parameter_value,
          display: r.value_display,
          ok: r.ok,
          error: r.error ?? null,
          apogee: r.results ? q(r.results.maxAltitude, "length") : null,
          max_velocity: r.results ? q(r.results.maxVelocity, "velocity") : null,
          time_to_apogee: r.results ? q(r.results.timeToApogee, "time") : null,
          ground_hit_velocity: r.results ? q(r.results.groundHitVelocity, "velocity") : null,
          stability_calibers: r.stability_calibers ?? null,
          stability_burnout_calibers: r.stability_burnout_calibers ?? null,
        })),
        best_apogee_index: best ? rows.indexOf(best) : null,
        restored: restoredNote,
      });
    }
  );
}

