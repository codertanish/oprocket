import { describe, expect, it } from "vitest";
import { ToolError } from "../src/errors.js";
import { resolveComponent, verdictOf, verdictText, type EngineProp, type Node } from "../src/model.js";
import { planEdits } from "../src/props.js";
import { nearestIndex, normVar, pickRows } from "../src/results.js";
import { describe as fmt, num, parseQuantity, q, QuantityError, short } from "../src/units.js";

const si = (x: unknown, kind?: Parameters<typeof parseQuantity>[1]) => parseQuantity(x, kind).si;

describe("parseQuantity", () => {
  it("treats bare numbers and numeric strings as SI", () => {
    expect(si(0.025)).toBe(0.025);
    expect(si("0.025")).toBe(0.025);
    expect(si(" 3 ")).toBe(3);
    expect(si("-2.5")).toBe(-2.5);
    expect(si("1e-3")).toBeCloseTo(0.001, 12);
    expect(parseQuantity(5).kind).toBeUndefined();
  });

  it("parses lengths", () => {
    expect(si("25 mm")).toBeCloseTo(0.025, 12);
    expect(si("25mm")).toBeCloseTo(0.025, 12);
    expect(si("2.5 cm")).toBeCloseTo(0.025, 12);
    expect(si("1.5 in")).toBeCloseTo(0.0381, 12);
    expect(si('1.5"')).toBeCloseTo(0.0381, 12);
    expect(si("100 ft")).toBeCloseTo(30.48, 10);
    expect(si("1 m")).toBe(1);
    expect(si("0.5 km")).toBe(500);
    expect(si("3 inches")).toBeCloseTo(0.0762, 12);
    expect(si("12 IN")).toBeCloseTo(0.3048, 12);
    expect(parseQuantity("25 mm").kind).toBe("length");
  });

  it("parses compound and fractional lengths", () => {
    expect(si("5 ft 3 in")).toBeCloseTo(5 * 0.3048 + 3 * 0.0254, 12);
    expect(si("5'3\"")).toBeCloseTo(5 * 0.3048 + 3 * 0.0254, 12);
    expect(si("1 1/2 in")).toBeCloseTo(0.0381, 12);
    expect(si("3/4 in")).toBeCloseTo(0.01905, 12);
  });

  it("parses masses", () => {
    expect(si("30 g")).toBeCloseTo(0.03, 12);
    expect(si("2 oz")).toBeCloseTo(0.0566990463, 9);
    expect(si("1 lb")).toBeCloseTo(0.45359237, 12);
    expect(si("1.5 kg")).toBe(1.5);
    expect(si("500 mg")).toBeCloseTo(0.0005, 12);
  });

  it("parses angles to radians", () => {
    expect(si("45 deg")).toBeCloseTo(Math.PI / 4, 12);
    expect(si("90°")).toBeCloseTo(Math.PI / 2, 12);
    expect(si("1.5 rad")).toBe(1.5);
    expect(si("-5 degrees")).toBeCloseTo((-5 * Math.PI) / 180, 12);
  });

  it("parses speeds, times, temperatures and pressures", () => {
    expect(si("10 mph")).toBeCloseTo(4.4704, 10);
    expect(si("36 km/h")).toBeCloseTo(10, 10);
    expect(si("10 m/s")).toBe(10);
    expect(si("100 ft/s")).toBeCloseTo(30.48, 10);
    expect(si("20 knots")).toBeCloseTo(10.2889, 3);
    expect(si("2 min")).toBe(120);
    expect(si("250 ms")).toBeCloseTo(0.25, 12);
    expect(si("20 C")).toBeCloseTo(293.15, 10);
    expect(si("68 F")).toBeCloseTo(293.15, 8);
    expect(si("300 K")).toBe(300);
    expect(si("1013.25 mbar")).toBeCloseTo(101325, 6);
    expect(si("14.7 psi")).toBeCloseTo(101352.9, 0);
  });

  it("rejects a unit of the wrong physical kind with a helpful message", () => {
    expect(() => parseQuantity("30 g", "length")).toThrow(/mass.*must be a length/);
    expect(() => parseQuantity("30 mm", "mass")).toThrow(/length but this value must be a mass/);
    expect(() => parseQuantity("10 mph", "angle")).toThrow(QuantityError);
    expect(parseQuantity("25 mm", "length").si).toBeCloseTo(0.025, 12);
  });

  it("rejects garbage with actionable errors", () => {
    expect(() => parseQuantity("twenty mm")).toThrow(/Cannot parse/);
    expect(() => parseQuantity("25 parsecs")).toThrow(/Unknown unit "parsecs"/);
    expect(() => parseQuantity("")).toThrow(/Empty value/);
    expect(() => parseQuantity("5 ft 3 kg")).toThrow(/Mixed units/);
    expect(() => parseQuantity(NaN)).toThrow(/finite/);
    expect(() => parseQuantity(Infinity)).toThrow(/finite/);
    expect(() => parseQuantity({} as unknown)).toThrow(/Expected a number/);
    expect(() => parseQuantity("25 mm extra words")).toThrow(QuantityError);
  });
});

describe("formatting", () => {
  it("shows SI and friendly units", () => {
    expect(fmt(0.025, "length")).toBe("25 mm (0.9843 in)");
    expect(fmt(1.5, "length")).toBe("1.5 m (4.921 ft)");
    expect(fmt(0.0123, "mass")).toBe("12.3 g (0.4339 oz)");
    expect(fmt(Math.PI / 4, "angle")).toBe("45° (0.7854 rad)");
    expect(fmt(4.4704, "velocity")).toBe("4.47 m/s (10 mph)");
    expect(short(0.0254, "length")).toBe("25.4 mm");
    expect(short(2, "length")).toBe("2 m");
    expect(q(0.025, "length")).toEqual({ value: 0.025, unit: "m", display: "25 mm (0.9843 in)" });
    expect(num(0)).toBe("0");
    expect(num(123456.789)).toBe("123457");
    expect(num(0.000012348)).toBe("1.235e-5");
  });
});

describe("verdicts", () => {
  it("classifies calibers like the spec says", () => {
    expect(verdictOf(0.4)).toBe("unstable");
    expect(verdictOf(0.99)).toBe("unstable");
    expect(verdictOf(1)).toBe("ok");
    expect(verdictOf(1.7)).toBe("ok");
    expect(verdictOf(2)).toBe("ok");
    expect(verdictOf(2.4)).toBe("overstable");
    expect(verdictText(-0.5)).toMatch(/AHEAD/);
    expect(verdictText(1.5, false)).toMatch(/no motor is loaded/);
  });
});

describe("trajectory row selection", () => {
  const time = Array.from({ length: 1000 }, (_, i) => i * 0.01);
  it("keeps first, last and event samples within the row budget", () => {
    const rows = pickRows(time, [0.73, 3.48, 9.9], 25);
    expect(rows.length).toBe(25);
    expect(rows[0]).toBe(0);
    expect(rows[rows.length - 1]).toBe(999);
    for (const t of [0.73, 3.48, 9.9]) expect(rows).toContain(nearestIndex(time, t));
    expect([...rows].sort((a, b) => a - b)).toEqual(rows);
    expect(new Set(rows).size).toBe(rows.length);
  });
  it("returns everything when the series is short", () => {
    expect(pickRows([0, 1, 2], [1], 25)).toEqual([0, 1, 2]);
  });
  it("normalises variable names", () => {
    expect(normVar("Vertical velocity")).toBe("vertical_velocity");
    expect(normVar(" mach-number ")).toBe("mach_number");
  });
});

const prop = (p: Partial<EngineProp> & { name: string; kind: EngineProp["kind"] }): EngineProp => ({
  label: p.name,
  value: 0,
  readOnly: false,
  ...p,
});

describe("planEdits (validation before anything reaches the engine)", () => {
  const props: EngineProp[] = [
    prop({ name: "outerRadius", kind: "number", quantity: "length", value: 0.0125 }),
    prop({ name: "length", kind: "number", quantity: "length", value: 0.3 }),
    prop({ name: "finCount", kind: "int", value: 3 }),
    prop({ name: "shapeType", kind: "enum", value: "OGIVE", options: ["CONICAL", "OGIVE", "HAACK"] }),
    prop({ name: "motorMount", kind: "boolean", value: false }),
    prop({ name: "name", kind: "string", value: "x" }),
    prop({ name: "mass", kind: "number", quantity: "mass", readOnly: true, value: 1 }),
    prop({ name: "launchLatitude", kind: "number", value: 45 }),
  ];

  it("converts units, aliases diameter->radius and canonicalises enums", () => {
    const plans = planEdits(props, { outerDiameter: "25 mm", length: "1.5 in", shapeType: "haack", finCount: 4, motorMount: "yes", name: 7 }, "BodyTube");
    const by = Object.fromEntries(plans.map((p) => [p.name, p.value]));
    expect(by.outerRadius).toBeCloseTo(0.0125, 12);
    expect(by.length).toBeCloseTo(0.0381, 12);
    expect(by.shapeType).toBe("HAACK");
    expect(by.finCount).toBe(4);
    expect(by.motorMount).toBe(true);
    expect(by.name).toBe("7");
  });

  it("is case/underscore tolerant for names", () => {
    expect(planEdits(props, { outer_radius: 0.01 }, "X")[0].name).toBe("outerRadius");
    expect(planEdits(props, { FINCOUNT: 2 }, "X")[0].name).toBe("finCount");
  });

  it("takes bare numbers as SI", () => {
    expect(planEdits(props, { length: 0.25 }, "X")[0].value).toBe(0.25);
  });

  it("launchLatitude is degrees: bare numbers stay, unit strings convert", () => {
    expect(planEdits(props, { launchLatitude: 28.6 }, "X")[0].value).toBe(28.6);
    expect(planEdits(props, { launchLatitude: "0.5 rad" }, "X")[0].value).toBeCloseTo(28.6479, 3);
  });

  it("explains every problem and suggests fixes", () => {
    const run = () => planEdits(props, { lenght: 1, mass: 2, shapeType: "PYRAMID", finCount: 2.5, outerRadius: "3 g" }, "BodyTube");
    expect(run).toThrow(ToolError);
    try {
      run();
    } catch (e) {
      const m = (e as Error).message;
      expect(m).toMatch(/Unknown property 'lenght'.*Did you mean: length/);
      expect(m).toMatch(/'mass' on BodyTube is read-only/);
      expect(m).toMatch(/not a valid value for 'shapeType'.*CONICAL, OGIVE, HAACK/);
      expect(m).toMatch(/whole number/);
      expect(m).toMatch(/is a mass but this value must be a length/);
      expect(m).toMatch(/nothing was changed/i);
    }
  });
});

describe("resolveComponent", () => {
  const n = (id: string, name: string, children: Node[] = []): Node => ({ id, type: "BodyTube", typeLabel: "Body tube", name, properties: [], children });
  const tree = n("aaaaaaaa-0000", "Rocket", [n("11111111-1", "Body tube"), n("22222222-2", "Fins"), n("22223333-3", "Fins")]);
  it("accepts full id, id prefix and unique name", () => {
    expect(resolveComponent(tree, "11111111-1").name).toBe("Body tube");
    expect(resolveComponent(tree, "1111").id).toBe("11111111-1");
    expect(resolveComponent(tree, "body tube").id).toBe("11111111-1");
  });
  it("errors helpfully on ambiguity and misses", () => {
    expect(() => resolveComponent(tree, "Fins")).toThrow(/matches 2 components by name/);
    expect(() => resolveComponent(tree, "2222")).toThrow(/ambiguous/);
    expect(() => resolveComponent(tree, "nope")).toThrow(/No component matches.*oprocket_get_rocket/);
  });
});
