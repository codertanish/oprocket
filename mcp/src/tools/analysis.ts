import * as z from "zod/v4";
import { ToolError } from "../errors.js";
import {
  compactNode,
  flatten,
  propsOf,
  resolveComponent,
  shortId,
  verdictOf,
  verdictText,
  type RocketView,
  type StabilityResult,
} from "../model.js";
import { fetchConfigs, fetchRocket, motorLabel, summaryData, summaryText, type ConfigInfo } from "../rocket.js";
import { describe, num, parseQuantity, q, QuantityError, short } from "../units.js";
import { mdTable, ok } from "../util.js";
import type { Define } from "./define.js";

const rocketId = z.string().min(1).describe("Rocket id from oprocket_new_rocket / oprocket_open_rocket (e.g. 'doc-1').");
const configId = z
  .string()
  .min(1)
  .optional()
  .describe("Flight configuration id (see oprocket_list_flight_configs). Default: the currently selected configuration.");

interface MotorSummary {
  digest: string;
  manufacturer: string;
  designation: string;
  commonName: string;
  diameter: number;
  length: number;
  type: string;
  totalImpulse: number;
  averageThrust: number;
  maxThrust: number;
  burnTime: number;
  launchMass: number;
  burnoutMass: number;
  propellantMass: number;
  /** standard ejection delays in seconds; null/non-finite = plugged (no ejection charge) */
  delays: (number | null)[];
}

interface MotorSet {
  manufacturer: string;
  designation: string;
  commonName: string;
  diameter: number;
  length: number;
  totalImpulse: number;
  impulseClass: string;
  type: string;
  motors: MotorSummary[];
}

const delayText = (d: number | null): string => (d === null || !Number.isFinite(d) ? "P" : num(d));

function toQuantity(value: unknown, kind: "length" | "impulse" | "time", field: string) {
  try {
    return parseQuantity(value, kind).si;
  } catch (e) {
    if (e instanceof QuantityError) throw new ToolError(`${field}: ${e.message}`);
    throw e;
  }
}

export function registerAnalysisTools(define: Define): void {
  define(
    "oprocket_stability",
    {
      title: "Stability analysis",
      description: `Compute the static stability of a rocket with OpenRocket's Barrowman method: centre of gravity (CG), centre of pressure (CP), the stability margin in calibers (CP-CG distance divided by the reference body diameter) and a plain-language verdict.

Rule of thumb: < 1 caliber = UNSTABLE/marginal, 1-2 = OK, > 2 = OVERSTABLE (stable but weathercocks). Margin is reported at launch (full motor) and at burnout. A motor must be assigned for a meaningful CG (oprocket_assign_motor).

Positions are metres from the nose tip (x grows aft); the output also gives mm/inches. Per-component CP contributions are included so you can see which part (usually the fins) moves CP.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        config_id: configId,
        mach: z.number().min(0).max(5).default(0.3).describe("Mach number for the CP calculation (OpenRocket GUI default 0.3)."),
        aoa_deg: z.number().min(0).max(90).default(0).describe("Angle of attack in DEGREES (not radians)."),
      }),
      readOnly: true,
    },
    async ({ rocket_id, config_id, mach, aoa_deg }, call) => {
      const r = await fetchRocket(call, rocket_id);
      const s = await call<StabilityResult>("stability.compute", {
        docId: rocket_id,
        mach,
        aoaDeg: aoa_deg,
        ...(config_id ? { configId: config_id } : {}),
      });
      const hasMotors = (await fetchConfigs(call, rocket_id)).find((c) => c.id === (config_id ?? r.summary.configId))?.hasMotors === true;
      const cal = s.marginCalibers;
      const lines = [
        `Stability at Mach ${num(s.mach)}, AOA ${num(s.aoaDeg)}°:`,
        `- CG (launch): ${describe(s.launchCgX, "length")} from nose; CG (burnout): ${describe(s.burnoutCgX, "length")}`,
        `- CP: ${describe(s.cpX, "length")} from nose`,
        `- Margin: ${cal.toFixed(2)} calibers at launch, ${s.marginCalibersBurnout.toFixed(2)} at burnout (${s.marginPercentLength.toFixed(1)}% of body length; 1 caliber = ${short(s.referenceLength, "length")})`,
        `- Mass: ${describe(s.launchMass, "mass")} at launch, ${describe(s.burnoutMass, "mass")} at burnout`,
        `Verdict: ${verdictText(cal, hasMotors)}`,
      ];
      if (s.marginCalibersBurnout > cal + 0.01) lines.push(`(Burnout margin is higher because the motor's propellant mass moves CG forward as it burns.)`);
      if (s.components.length) {
        lines.push("\nCP contribution by component:");
        lines.push(
          mdTable(
            ["component", "CP x (mm)", "CNα"],
            s.components.map((c) => [c.name, c.cpX * 1000, c.cnAlpha])
          )
        );
      }
      for (const w of s.warnings) lines.push(`Warning: ${w}`);
      return ok(lines.join("\n"), {
        rocket_id,
        conditions: { mach: s.mach, aoa_deg: s.aoaDeg },
        cg_x_from_nose: { launch: q(s.launchCgX, "length"), burnout: q(s.burnoutCgX, "length") },
        cp_x_from_nose: q(s.cpX, "length"),
        reference_length: q(s.referenceLength, "length"),
        margin_calibers: { launch: cal, burnout: s.marginCalibersBurnout },
        margin_percent_of_length: s.marginPercentLength,
        mass: { launch: q(s.launchMass, "mass"), burnout: q(s.burnoutMass, "mass") },
        verdict: verdictOf(cal),
        verdict_text: verdictText(cal, hasMotors),
        has_motors: hasMotors,
        components: s.components.map((c) => ({ id: c.id, name: c.name, cp_x: q(c.cpX, "length"), cn_alpha: c.cnAlpha, cd: c.cd })),
        warnings: s.warnings,
      });
    }
  );

  define(
    "oprocket_find_motors",
    {
      title: "Find motors",
      description: `Search OpenRocket's thrust-curve motor database (ThrustCurve.org data, thousands of commercial motors). All filters are optional and combined with AND; results are compact rows with the 'digest' you pass to oprocket_assign_motor / oprocket_get_motor.

Filters: free text (matches designation, common name, manufacturer), manufacturer, diameter (mount size, e.g. "24 mm"), impulse class letter ("C", "1/2A", "F"...), or a total-impulse range in newton-seconds. Bare numbers: diameter in METRES (0.024) and impulse in N·s; strings with units are safest ("29 mm").

Examples: C6 motors in a 24 mm mount -> query="C6", diameter="24 mm". Something in the D-E range for a 29 mm tube -> diameter="29 mm", min_total_impulse=10, max_total_impulse=40.`,
      inputSchema: z.strictObject({
        query: z.string().min(1).optional().describe("Text to match in designation / common name / manufacturer, e.g. 'C6', 'Estes', 'H128'."),
        manufacturer: z.string().min(1).optional().describe("Manufacturer name fragment, e.g. 'Estes', 'Cesaroni', 'AeroTech'."),
        diameter: z.union([z.number(), z.string()]).optional().describe("Motor diameter, e.g. \"24 mm\" or 0.024 (metres). Matches within 0.6 mm."),
        impulse_class: z.string().regex(/^(1\/[248]A|[A-Za-z])$/).optional().describe("NAR/TRA class: '1/2A', 'A', 'B', ... 'M'."),
        min_total_impulse: z.union([z.number(), z.string()]).optional().describe("Minimum total impulse, N·s (number) or e.g. \"40 Ns\"."),
        max_total_impulse: z.union([z.number(), z.string()]).optional().describe("Maximum total impulse, N·s (number) or e.g. \"80 Ns\"."),
        limit: z.number().int().min(1).max(50).default(15).describe("Rows to return (max 50)."),
        offset: z.number().int().min(0).default(0).describe("Rows to skip, for paging."),
      }),
      readOnly: true,
    },
    async (a, call) => {
      const params: Record<string, unknown> = { limit: Math.min(a.offset + a.limit, 400) };
      if (a.query) params.query = a.query;
      if (a.manufacturer) params.manufacturer = a.manufacturer;
      let diameterM: number | undefined;
      if (a.diameter !== undefined) {
        diameterM = toQuantity(a.diameter, "length", "diameter");
        params.diameterMm = diameterM * 1000;
      }
      if (a.impulse_class) params.impulseClass = a.impulse_class;
      if (a.min_total_impulse !== undefined) params.minImpulseNs = toQuantity(a.min_total_impulse, "impulse", "min_total_impulse");
      if (a.max_total_impulse !== undefined) params.maxImpulseNs = toQuantity(a.max_total_impulse, "impulse", "max_total_impulse");
      const res = await call<{ results: MotorSet[]; totalMatches: number }>("motors.search", params);
      const page = res.results.slice(a.offset, a.offset + a.limit);
      const rows = page.map((s) => {
        const m = s.motors[0];
        return {
          designation: s.designation,
          common_name: s.commonName,
          manufacturer: s.manufacturer,
          diameter: q(s.diameter, "length"),
          length: q(s.length, "length"),
          total_impulse_ns: s.totalImpulse,
          impulse_class: s.impulseClass,
          type: s.type,
          average_thrust_n: m?.averageThrust ?? null,
          max_thrust_n: m?.maxThrust ?? null,
          burn_time_s: m?.burnTime ?? null,
          delays_s: (m?.delays ?? []).map((d) => (d === null || !Number.isFinite(d) ? null : d)),
          launch_mass: m ? q(m.launchMass, "mass") : null,
          digest: m?.digest ?? null,
          other_digests: s.motors.slice(1, 4).map((x) => x.digest),
        };
      });
      const nextOffset = a.offset + page.length;
      const hasMore = res.totalMatches > nextOffset;
      let text: string;
      if (page.length === 0) {
        text = `No motors match.`;
        if (diameterM !== undefined && diameterM > 1) text += ` Your diameter was read as ${num(diameterM)} m: bare numbers are metres, write "24 mm" instead.`;
        else text += ` Loosen a filter (drop manufacturer/impulse range), or check diameter is a standard mount size (13, 18, 24, 29, 38, 54, 75, 98 mm).`;
      } else {
        text =
          `${res.totalMatches} matching motor group(s); showing ${a.offset + 1}-${a.offset + page.length}.\n` +
          mdTable(
            ["designation", "mfr", "Ø mm", "len mm", "impulse Ns (class)", "avg N", "burn s", "delays s", "digest"],
            rows.map((r) => [
              r.designation,
              r.manufacturer,
              r.diameter.value * 1000,
              r.length.value * 1000,
              `${num(r.total_impulse_ns)} (${r.impulse_class})`,
              r.average_thrust_n,
              r.burn_time_s,
              r.delays_s.map(delayText).join("/"),
              r.digest,
            ])
          ) +
          (hasMore ? `\n\nMore results: call again with offset=${nextOffset}.` : "") +
          `\n\nAssign with oprocket_assign_motor (digest + mount_id of a BodyTube/InnerTube). Mount inner diameter must be >= motor Ø.`;
      }
      return ok(text, {
        total_matches: res.totalMatches,
        count: page.length,
        offset: a.offset,
        has_more: hasMore,
        ...(hasMore ? { next_offset: nextOffset } : {}),
        motors: rows,
      });
    }
  );

  define(
    "oprocket_get_motor",
    {
      title: "Get motor details",
      description: "Details of one motor by digest (from oprocket_find_motors): dimensions, masses, total impulse, average/max thrust, burn time, available ejection delays and a down-sampled thrust curve (time vs thrust).",
      inputSchema: z.strictObject({
        digest: z.string().min(8).describe("Motor digest from oprocket_find_motors."),
        curve_points: z.number().int().min(2).max(60).default(12).describe("Approximate number of thrust-curve rows to return."),
      }),
      readOnly: true,
    },
    async ({ digest, curve_points }, call) => {
      const m = await call<MotorSummary & { time: number[]; thrust: number[] }>("motors.get", { digest });
      const n = m.time.length;
      const idx = new Set<number>([0, n - 1]);
      let peak = 0;
      m.thrust.forEach((v, i) => {
        if (v > m.thrust[peak]) peak = i;
      });
      idx.add(peak);
      for (let i = 0; i < curve_points; i++) idx.add(Math.round((i * (n - 1)) / Math.max(1, curve_points - 1)));
      const picked = [...idx].sort((a, b) => a - b);
      const curve = picked.map((i) => ({ time_s: m.time[i], thrust_n: m.thrust[i] }));
      const text =
        `${m.manufacturer} ${m.designation}${m.commonName && m.commonName !== m.designation ? ` (${m.commonName})` : ""} - ${m.type}\n` +
        `- Size: Ø${num(m.diameter * 1000)} mm × ${num(m.length * 1000)} mm; mass ${describe(m.launchMass, "mass")} loaded, ${describe(m.burnoutMass, "mass")} burnt out (propellant ${short(m.propellantMass, "mass")})\n` +
        `- Total impulse ${num(m.totalImpulse)} N·s; average thrust ${num(m.averageThrust)} N; max ${num(m.maxThrust)} N; burn time ${num(m.burnTime)} s\n` +
        `- Standard ejection delays: ${m.delays.length ? m.delays.map((d) => (d === null || !Number.isFinite(d) ? "P (plugged, no ejection)" : num(d) + " s")).join(", ") : "n/a"}\n` +
        `- Thrust curve (${n} points, showing ${curve.length}):\n` +
        mdTable(["t (s)", "thrust (N)"], curve.map((c) => [c.time_s, c.thrust_n]));
      return ok(text, {
        digest: m.digest,
        manufacturer: m.manufacturer,
        designation: m.designation,
        common_name: m.commonName,
        type: m.type,
        diameter: q(m.diameter, "length"),
        length: q(m.length, "length"),
        launch_mass: q(m.launchMass, "mass"),
        burnout_mass: q(m.burnoutMass, "mass"),
        propellant_mass: q(m.propellantMass, "mass"),
        total_impulse_ns: m.totalImpulse,
        average_thrust_n: m.averageThrust,
        max_thrust_n: m.maxThrust,
        burn_time_s: m.burnTime,
        delays_s: m.delays.map((d) => (d === null || !Number.isFinite(d) ? null : d)),
        curve_point_count: n,
        thrust_curve: curve,
      });
    }
  );

  define(
    "oprocket_assign_motor",
    {
      title: "Assign motor",
      description: `Put a motor into a motor mount for a flight configuration (replacing any motor already there). mount_id is the BodyTube or InnerTube that holds the motor (it is flagged as a motor mount automatically). The assigned configuration becomes the selected one, so stability/simulation immediately reflect the motor.

The motor must physically fit: motor diameter <= mount inner diameter (a warning is given if not), length <= mount length (+ overhang). delay is the ejection delay (seconds, or "5 s"); use "plugged" for a plugged motor (no ejection charge, e.g. boosters or a separate recovery system). Default = the motor's first standard delay.

Get digests from oprocket_find_motors. Returns the updated summary including stability with the motor loaded.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        mount_id: z.string().min(1).describe("BodyTube or InnerTube id (prefix or unique name also accepted) that will hold the motor."),
        digest: z.string().min(8).describe("Motor digest from oprocket_find_motors."),
        config_id: configId,
        delay: z.union([z.number().min(0), z.string()]).optional().describe("Ejection delay: seconds (number) or e.g. \"7 s\"; \"plugged\" = no ejection charge. Default: motor's first standard delay."),
        ignition_event: z.string().optional().describe("When the motor ignites: AUTOMATIC | LAUNCH | EJECTION_CHARGE | BURNOUT | NEVER (see oprocket_set_motor_ignition). Default: keep the mount's previous ignition choice, else AUTOMATIC."),
        ignition_delay: z.union([z.number().min(0), z.string()]).optional().describe("Seconds after the ignition event (number or \"0.5 s\"). Default: keep the previous choice, else 0."),
      }),
      idempotent: true,
    },
    async ({ rocket_id, mount_id, digest, config_id, delay, ignition_event, ignition_delay }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const mount = resolveComponent(before.tree, mount_id, "mount_id");
      const candidates = flatten(before.tree)
        .map((x) => x.node)
        .filter((n) => n.type === "InnerTube" || n.type === "BodyTube");
      if (mount.type !== "InnerTube" && mount.type !== "BodyTube") {
        throw new ToolError(
          `${mount.type} "${mount.name}" cannot hold a motor. Use a BodyTube or InnerTube: ${candidates.map((c) => `${c.type} "${c.name}" (${shortId(c.id)})`).join("; ") || "none yet - add an InnerTube with oprocket_add_component"}.`
        );
      }
      const motor = await call<MotorSummary>("motors.get", { digest });
      const warnings: string[] = [];
      const mp = propsOf(mount);
      const inner = mp.get("innerRadius")?.value;
      if (typeof inner === "number" && motor.diameter > inner * 2 + 0.0005) {
        warnings.push(
          `Motor Ø ${num(motor.diameter * 1000)} mm does NOT fit the mount's inner Ø ${num(inner * 2000)} mm. Increase the mount diameter (edit innerDiameter) or pick a smaller motor; OpenRocket will still simulate it.`
        );
      }
      const mlen = mount.length;
      const overhang = mp.get("motorOverhang")?.value;
      if (typeof mlen === "number" && motor.length > mlen + (typeof overhang === "number" ? overhang : 0) + 0.002) {
        warnings.push(`Motor length ${num(motor.length * 1000)} mm exceeds the mount length ${num(mlen * 1000)} mm; it will stick out of the rocket (motorOverhang).`);
      }
      const params: Record<string, unknown> = { docId: rocket_id, mountId: mount.id, digest };
      if (config_id) params.configId = config_id;
      if (delay !== undefined) {
        const plugged = typeof delay === "string" && /^\s*(p|plug(ged)?|none|no ejection)\s*$/i.test(delay);
        params.delay = plugged ? "plugged" : toQuantity(delay, "time", "delay");
      }
      if (ignition_event !== undefined) params.ignitionEvent = ignition_event.trim().toUpperCase().replace(/[\s-]+/g, "_");
      if (ignition_delay !== undefined) params.ignitionDelay = toQuantity(ignition_delay, "time", "ignition_delay");
      let after: RocketView;
      try {
        after = await call<RocketView>("motors.assign", params);
      } catch (e) {
        if (e instanceof Error && /not a motor mount/i.test(e.message)) {
          throw new ToolError(`${mount.type} "${mount.name}" is not a motor mount. Candidates: ${candidates.map((c) => `${c.type} "${c.name}" (${shortId(c.id)})`).join("; ")}.`);
        }
        throw e;
      }
      const configs = await fetchConfigs(call, rocket_id);
      const cfg = configs.find((c) => c.selected) ?? configs[0];
      const text =
        `Assigned ${motor.manufacturer} ${motor.designation} (${num(motor.totalImpulse)} N·s, ${motor.type}) to ${mount.type} "${mount.name}" in flight config ${cfg?.name ?? "(selected)"}.\n` +
        warnings.map((w) => `WARNING: ${w}`).join("\n") +
        (warnings.length ? "\n" : "") +
        `\n${summaryText(after.summary, configs)}`;
      return ok(text, {
        rocket_id,
        assigned: { mount_id: mount.id, digest, designation: motor.designation, manufacturer: motor.manufacturer, config_id: cfg?.id ?? null },
        warnings,
        summary: summaryData(after.summary, configs),
        tree: compactNode(after.tree, true),
      });
    }
  );

  define(
    "oprocket_clear_motor",
    {
      title: "Clear motor",
      description: "Remove the motor from a motor mount in a flight configuration (the mount component itself stays). Simulations of that configuration will not fly until a motor is assigned again.",
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        mount_id: z.string().min(1).describe("BodyTube/InnerTube id (prefix or unique name also accepted)."),
        config_id: configId,
      }),
      destructive: true,
      idempotent: true,
    },
    async ({ rocket_id, mount_id, config_id }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const mount = resolveComponent(before.tree, mount_id, "mount_id");
      const after = await call<RocketView>("motors.clear", { docId: rocket_id, mountId: mount.id, ...(config_id ? { configId: config_id } : {}) });
      const configs = await fetchConfigs(call, rocket_id);
      return ok(`Cleared the motor from ${mount.type} "${mount.name}".\n\n${summaryText(after.summary, configs)}`, {
        rocket_id,
        cleared_mount_id: mount.id,
        summary: summaryData(after.summary, configs),
      });
    }
  );

  define(
    "oprocket_list_flight_configs",
    {
      title: "List flight configurations",
      description: "List the flight configurations of a rocket (motor loadouts). Each simulation flies one configuration. Shows the motors assigned in each and which is currently selected for the design view.",
      inputSchema: z.strictObject({ rocket_id: rocketId }),
      readOnly: true,
    },
    async ({ rocket_id }, call) => {
      const configs = await fetchConfigs(call, rocket_id);
      const text = configs.length
        ? mdTable(
            ["config_id", "name", "selected", "motors", "stage separation"],
            configs.map((c: ConfigInfo) => [
              c.id,
              c.name || "(unnamed)",
              c.selected ? "yes" : "",
              c.motors.map(motorLabel).join("; ") || "none",
              (c.separations ?? []).map((s) => `${s.stageName}: ${s.event}${s.delay > 0 ? " +" + num(s.delay) + " s" : ""}`).join("; ") || "-",
            ])
          )
        : "No flight configurations.";
      return ok(text, {
        rocket_id,
        configs: configs.map((c) => ({
          id: c.id,
          name: c.name,
          selected: c.selected,
          has_motors: c.hasMotors,
          motors: c.motors.map((m) => ({
            mount_id: m.mountComponentId,
            mount_name: m.mountName,
            motor: m.motor,
            delay_s: m.delay,
            plugged: m.delay === null,
            motor_count: m.motorCount ?? 1,
            ignition_event: m.ignitionEvent,
            ignition_delay_s: m.ignitionDelay,
          })),
          stage_separations: (c.separations ?? []).map((s) => ({
            stage_id: s.stageId,
            stage_name: s.stageName,
            stage_number: s.stageNumber,
            event: s.event,
            delay_s: s.delay,
            altitude: q(s.altitude, "length"),
          })),
        })),
      });
    }
  );
}

