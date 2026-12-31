import * as z from "zod/v4";
import { VALID_PARENTS, validParentTypes, PREFERRED_PARENT } from "../compat.js";
import { ToolError } from "../errors.js";
import {
  compactNode,
  findNode,
  flatten,
  listableProps,
  parentOf,
  propText,
  propValue,
  resolveComponent,
  shortId,
  treeText,
  verdictOf,
  type EngineProp,
  type Node,
  type RocketView,
} from "../model.js";
import { nearlyEqual, planEdits, type PlannedEdit } from "../props.js";
import { fetchConfigs, fetchRocket, summaryData, summaryText } from "../rocket.js";
import { mdTable, ok } from "../util.js";
import { describe, short } from "../units.js";
import type { Define } from "./define.js";

const rocketId = z.string().min(1).describe("Rocket id from oprocket_new_rocket / oprocket_open_rocket / oprocket_list_open_rockets (e.g. 'doc-1').");
const componentRef = (what: string) =>
  z.string().min(1).describe(`${what}. Full id, a unique id prefix (the 8-character ids shown in the tree text work), or a unique component name.`);

const propertyValue = z.union([z.number(), z.string(), z.boolean()]);
const propertiesSchema = z
  .record(z.string(), propertyValue)
  .describe(
    "Map of property name -> new value. Numbers are SI (metres, kilograms, radians, seconds) unless given as a string with a unit: \"25 mm\", \"1.5 in\", \"30 g\", \"2 oz\", \"45 deg\". " +
      "Enums by constant name (e.g. shapeType: \"OGIVE\"), booleans as true/false, counts as integers. " +
      "Note OpenRocket stores RADII: use outerRadius, or the convenience alias outerDiameter (any '<x>Diameter' maps to '<x>Radius' = value/2). " +
      "Discover names with oprocket_get_component_properties."
  );

const COMPONENT_TYPES = Object.keys(VALID_PARENTS) as [string, ...string[]];

function candidateParents(tree: Node, type: string): Node[] {
  const valid = validParentTypes(type);
  return flatten(tree)
    .map((x) => x.node)
    .filter((n) => valid.includes(n.type));
}

function nodeLabel(n: Node): string {
  return `${n.type} "${n.name}" (${shortId(n.id)})`;
}

function invalidParentMessage(tree: Node, type: string, parent: Node): string {
  const valid = validParentTypes(type);
  const cands = candidateParents(tree, type);
  return (
    `${type} cannot be added to ${nodeLabel(parent)}: ${type} can only go inside ${valid.join(" / ") || "(unknown)"}.` +
    (cands.length ? ` Valid parents in this rocket: ${cands.map(nodeLabel).join("; ")}.` : ` This rocket has none yet - add a ${valid[0]} first.`)
  );
}

function pickDefaultParent(tree: Node, type: string): Node {
  const valid = validParentTypes(type);
  const cands = candidateParents(tree, type);
  if (cands.length === 0) {
    throw new ToolError(`No valid parent for ${type}: it must go inside ${valid.join(" / ")}, and this rocket has none yet. Add a ${valid[0]} first (oprocket_add_component).`);
  }
  if (cands.length === 1) return cands[0];
  const preferred = PREFERRED_PARENT[type] ?? "BodyTube";
  const pref = cands.filter((c) => c.type === preferred);
  if (pref.length === 1) return pref[0];
  throw new ToolError(`Several parents could take this ${type}; pass parent_id. Candidates: ${cands.map(nodeLabel).join("; ")}.`);
}

interface Change {
  property: string;
  requested: unknown;
  before: unknown;
  after: unknown;
  before_text: string;
  after_text: string;
  note?: string;
  adjusted?: boolean;
}

function diffChanges(plans: PlannedEdit[], before: Node | undefined, after: Node): Change[] {
  const bmap = new Map((before?.properties ?? []).map((p) => [p.name, p]));
  const amap = new Map(after.properties.map((p) => [p.name, p]));
  return plans.map((pl) => {
    const b = bmap.get(pl.name);
    const a = amap.get(pl.name) as EngineProp | undefined;
    const adjusted = !!a && !nearlyEqual(a.value, pl.value);
    return {
      property: pl.name,
      requested: pl.requested,
      before: b ? propValue(b) : null,
      after: a ? propValue(a) : null,
      before_text: b ? propText(b) : "(new)",
      after_text: a ? propText(a) : "?",
      note: pl.note,
      adjusted,
    };
  });
}

function changesText(changes: Change[]): string {
  return changes
    .map(
      (c) =>
        `- ${c.property}: ${c.before_text} -> ${c.after_text}` +
        (c.adjusted ? `  [OpenRocket adjusted your value ${JSON.stringify(c.requested)} (limits/dependencies); the stored value is the 'after']` : "") +
        (c.note ? `  (${c.note})` : "")
    )
    .join("\n");
}

function stabilityDelta(before: RocketView["summary"] | undefined, after: RocketView["summary"]): string {
  const a = `${after.stabilityCalibers.toFixed(2)} cal`;
  if (!before || before.length === 0) return `Stability now ${a}.`;
  return `Stability: ${before.stabilityCalibers.toFixed(2)} -> ${a} (CP ${short(before.cpX, "length")} -> ${short(after.cpX, "length")}, CG ${short(before.launchCgX, "length")} -> ${short(after.launchCgX, "length")}).`;
}

export function registerDesignTools(define: Define): void {
  define(
    "oprocket_get_rocket",
    {
      title: "Get rocket design",
      description: `Return the rocket as a compact component tree (id, type, name, x position from the nose tip, key dimensions, mass) plus a summary: total length, mass (launch/burnout), CG, CP and stability in calibers with a plain-language verdict.

Use this after every change to see the current state. Positions x are measured from the nose tip, increasing aft. Stability is computed at Mach 0.3, AOA 0 for the selected flight configuration (use oprocket_stability for other conditions).

To see EVERY editable property of one component pass detail_component_id (or use oprocket_get_component_properties).`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        detail_component_id: componentRef("Optional: component whose full property list to include").optional(),
        show_all: z.boolean().default(false).describe("With detail_component_id: also list read-only and rarely-used properties."),
      }),
      readOnly: true,
    },
    async ({ rocket_id, detail_component_id, show_all }, call) => {
      const r = await fetchRocket(call, rocket_id);
      const configs = await fetchConfigs(call, rocket_id);
      let text = `${summaryText(r.summary, configs)}\n\nComponent tree (ids in [brackets]; @ = x from nose tip):\n${treeText(r.tree)}`;
      const data: Record<string, unknown> = {
        rocket_id,
        summary: summaryData(r.summary, configs),
        tree: compactNode(r.tree, true),
      };
      if (detail_component_id) {
        const node = resolveComponent(r.tree, detail_component_id, "detail_component_id");
        const d = propertiesBlock(node, show_all);
        text += `\n\n${d.text}`;
        data.detail = d.data;
      }
      return ok(text, data);
    }
  );

  define(
    "oprocket_get_component_properties",
    {
      title: "Get component properties",
      description: `List the properties of one component with current values (SI value plus friendly units), kind (number/int/boolean/string/enum), allowed enum values and whether each is editable. The names are exactly the keys accepted by oprocket_edit_component / oprocket_add_component.

By default only editable, commonly-used properties are shown; set show_all=true for read-only/derived values too.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: componentRef("Component to inspect"),
        show_all: z.boolean().default(false).describe("Include read-only and rarely used properties."),
      }),
      readOnly: true,
    },
    async ({ rocket_id, component_id, show_all }, call) => {
      const r = await fetchRocket(call, rocket_id);
      const node = resolveComponent(r.tree, component_id);
      const d = propertiesBlock(node, show_all);
      return ok(d.text, { rocket_id, ...d.data });
    }
  );

  define(
    "oprocket_list_component_types",
    {
      title: "List component types",
      description: `List the component types you can add with oprocket_add_component, grouped by category, with the parent types each one may be placed inside (the engine rejects other combinations).

Typical build order: NoseCone -> BodyTube -> (Transition -> BodyTube ...) then FinSet / LaunchLug on a BodyTube, InnerTube (motor mount) inside the lowest BodyTube, Parachute / ShockCord / MassComponent inside body tubes or the nose cone. Multi-stage: add another AxialStage to the Rocket; boosters/pods via ParallelStage / PodSet inside a BodyTube.`,
      inputSchema: z.strictObject({}),
      readOnly: true,
    },
    async (_a, call) => {
      const { types } = await call<{ types: { type: string; category: string; label: string }[] }>("component.catalog");
      const data = types.map((t) => ({
        type: t.type,
        category: t.category,
        label: t.label,
        valid_parents: validParentTypes(t.type),
      }));
      const cats = [...new Set(data.map((d) => d.category))];
      const text = cats
        .map(
          (c) =>
            `## ${c}\n` +
            data
              .filter((d) => d.category === c)
              .map((d) => `- ${d.type} (${d.label}) -> goes inside: ${d.valid_parents.join(", ") || "(see engine)"}`)
              .join("\n")
        )
        .join("\n\n");
      return ok(text, { types: data });
    }
  );

  define(
    "oprocket_add_component",
    {
      title: "Add component",
      description: `Add a component to the rocket and optionally set its properties in the same call.

parent_id is optional: when omitted the server picks the only valid parent (e.g. the sustainer stage for nose cones/body tubes, the single body tube for fins). If several parents are possible you get a list of candidates. A NoseCone with no index is inserted at the FRONT (index 0); other body parts are appended aft of the existing ones (order of nose/tubes/transitions defines the rocket's shape from front to back).

properties: name -> value, e.g. {"length":"100 mm","outerDiameter":"24.8 mm","shapeType":"OGIVE"} - bare numbers are SI (metres, kg, radians). If any property is invalid nothing is added.

Examples:
- Nose cone: type=NoseCone, properties={"shapeType":"OGIVE","length":"90 mm","aftRadius":"12.4 mm"}
- Body tube: type=BodyTube, properties={"length":"300 mm","outerDiameter":"25 mm"}
- Fins: type=TrapezoidFinSet, properties={"finCount":3,"rootChord":"60 mm","tipChord":"30 mm","height":"40 mm","sweep":"20 mm"}
- Motor mount: type=InnerTube (then oprocket_assign_motor).
- Parachute: type=Parachute, properties={"diameter":"300 mm","material":"Ripstop nylon","deployEvent":"ALTITUDE","deployAltitude":"100 m"}

Material: any component with a material accepts "material": <name> (an enum; the allowed names are listed by oprocket_get_component_properties and an unknown name returns the options). Recovery devices also take deployEvent (LAUNCH|EJECTION|APOGEE|ALTITUDE|LOWER_STAGE_SEPARATION|NEVER), deployAltitude (length above ground, used with ALTITUDE) and deployDelay (time after the event).`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        type: z.enum(COMPONENT_TYPES).describe("Component type (see oprocket_list_component_types)."),
        parent_id: componentRef("Parent component to insert into (default: chosen automatically)").optional(),
        index: z.number().int().min(0).optional().describe("Position among the parent's children (0 = front-most). Default: front for NoseCone, otherwise append."),
        properties: propertiesSchema.optional(),
      }),
    },
    async ({ rocket_id, type, parent_id, index, properties }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const parent = parent_id ? resolveComponent(before.tree, parent_id, "parent_id") : pickDefaultParent(before.tree, type);
      if (!validParentTypes(type).includes(parent.type) && validParentTypes(type).length > 0) {
        throw new ToolError(invalidParentMessage(before.tree, type, parent));
      }
      const idx = index ?? (type === "NoseCone" ? 0 : undefined);
      const added = await call<RocketView & { id: string }>("component.add", {
        docId: rocket_id,
        type,
        parentId: parent.id,
        ...(idx !== undefined ? { index: idx } : {}),
      });
      let latest: RocketView = added;
      let changes: Change[] = [];
      if (properties && Object.keys(properties).length > 0) {
        const fresh = findNode(added.tree, added.id);
        try {
          if (!fresh) throw new ToolError("Internal error: new component not found in tree.");
          const plans = planEdits(fresh.properties, properties, `${type}`);
          latest = await call<RocketView & { id: string }>("component.setProperties", {
            docId: rocket_id,
            id: added.id,
            properties: Object.fromEntries(plans.map((p) => [p.name, p.value])),
          });
          changes = diffChanges(plans, fresh, findNode(latest.tree, added.id)!);
        } catch (e) {
          // roll back so a failed add leaves the design untouched
          await call("component.remove", { docId: rocket_id, id: added.id }).catch(() => undefined);
          throw e;
        }
      }
      const node = findNode(latest.tree, added.id)!;
      const configs = await fetchConfigs(call, rocket_id);
      const text =
        `Added ${nodeLabel(node)} inside ${nodeLabel(parent)}${typeof node.absX === "number" ? ` at x=${short(node.absX, "length")} from nose tip` : ""}.` +
        (changes.length ? `\nProperties set:\n${changesText(changes)}` : "") +
        `\n\n${stabilityDelta(before.summary, latest.summary)}\n\n${summaryText(latest.summary, configs)}\n\nTree:\n${treeText(latest.tree, 0, node.id)}`;
      return ok(text, {
        rocket_id,
        added: { id: node.id, type: node.type, name: node.name, parent_id: parent.id },
        changes,
        summary: summaryData(latest.summary, configs),
        tree: compactNode(latest.tree, true),
      });
    }
  );

  define(
    "oprocket_edit_component",
    {
      title: "Edit component properties",
      description: `Change one or more properties of an existing component (dimensions, counts, shape, material, parachute deployment, mass overrides, names, ...). All values are validated and unit-converted first; if any is invalid NOTHING is changed.

Numbers are SI (m, kg, rad, s) unless given as strings with units ("25 mm", "1.5 in", "30 g", "45 deg"). The result shows before -> after for every property (OpenRocket may clamp values, which is reported) and how static stability changed.

Examples: fin span -> {"height":"45 mm"}; body diameter -> {"outerDiameter":"29 mm"}; fin count -> {"finCount":4}; nose shape -> {"shapeType":"HAACK"}; rename -> {"name":"Main tube"}; material -> {"material":"Fiberglass"} (valid names via oprocket_get_component_properties); parachute opens at 80 m -> {"deployEvent":"ALTITUDE","deployAltitude":"80 m"}; delay after apogee -> {"deployEvent":"APOGEE","deployDelay":"1 s"}.
Repeated parts: launch lugs, rail buttons, centering rings, bulkheads, pods (PodSet) and boosters (ParallelStage) take {"instanceCount":3} (spacing: instanceSeparation, or angleOffset/radiusOffset for pods/boosters; the tree shows "×3 instances"); fin sets use finCount. A motor mount's cluster is {"cluster":"3-ring"} (single, double, 3-row, 4-row, 3-ring, 4-ring, 5-ring, 6-ring, 3-star, 4-star, 5-star, 6-star, 9-grid, 9-star). Notes on any component: {"comment":"text"}; the Rocket itself also takes designer, revision, kitName. Catalogue parts: oprocket_apply_preset; freeform fin outline: oprocket_set_fin_points; staging/ignition: oprocket_set_stage_separation, oprocket_set_motor_ignition.
Use oprocket_get_component_properties to see valid names for a component.`,
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: componentRef("Component to edit"),
        properties: propertiesSchema,
      }),
      idempotent: true,
    },
    async ({ rocket_id, component_id, properties }, call) => {
      if (Object.keys(properties).length === 0) {
        throw new ToolError("'properties' is empty. Give at least one property, e.g. {\"length\": \"100 mm\"}; see oprocket_get_component_properties for names.");
      }
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id);
      const plans = planEdits(node.properties, properties, `${node.type} "${node.name}"`);
      const after = await call<RocketView>("component.setProperties", {
        docId: rocket_id,
        id: node.id,
        properties: Object.fromEntries(plans.map((p) => [p.name, p.value])),
      });
      const afterNode = findNode(after.tree, node.id)!;
      const changes = diffChanges(plans, node, afterNode);
      const configs = await fetchConfigs(call, rocket_id);
      const text =
        `Edited ${nodeLabel(afterNode)}:\n${changesText(changes)}\n\n${stabilityDelta(before.summary, after.summary)}\n${
          after.summary.length > 0 ? "Verdict: " + verdictOneLine(after.summary.stabilityCalibers, after.summary.hasMotors) : ""
        }`;
      return ok(text, {
        rocket_id,
        component: { id: node.id, type: node.type, name: afterNode.name },
        changes,
        stability: {
          calibers_before: before.summary.stabilityCalibers,
          calibers_after: after.summary.stabilityCalibers,
          verdict: verdictOf(after.summary.stabilityCalibers),
        },
        summary: summaryData(after.summary, configs),
      });
    }
  );

  define(
    "oprocket_remove_component",
    {
      title: "Remove component",
      description: "Delete a component AND everything inside it (e.g. removing a body tube removes its fins, inner tube, parachute). The rocket root and the last stage cannot be removed. Check the tree with oprocket_get_rocket first; there is no undo (re-add or reopen the file).",
      inputSchema: z.strictObject({ rocket_id: rocketId, component_id: componentRef("Component to delete") }),
      destructive: true,
    },
    async ({ rocket_id, component_id }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id);
      if (node.type === "Rocket") throw new ToolError("The rocket root cannot be removed. Close it with oprocket_close_rocket instead.");
      if (node.type === "AxialStage" && before.tree.children.length <= 1) {
        throw new ToolError("This is the only stage; remove its parts instead (oprocket_remove_component on its children).");
      }
      let nested = 0;
      flatten(node).forEach(() => nested++);
      const after = await call<RocketView>("component.remove", { docId: rocket_id, id: node.id });
      const configs = await fetchConfigs(call, rocket_id);
      return ok(
        `Removed ${nodeLabel(node)}${nested > 1 ? ` and ${nested - 1} component(s) inside it` : ""}.\n\n${stabilityDelta(before.summary, after.summary)}\n\n${treeText(after.tree)}`,
        {
          rocket_id,
          removed: { id: node.id, type: node.type, name: node.name, components_removed: nested },
          summary: summaryData(after.summary, configs),
          tree: compactNode(after.tree, true),
        }
      );
    }
  );

  define(
    "oprocket_move_component",
    {
      title: "Move component",
      description: "Move a component (with its children) to a different parent and/or position, e.g. move a parachute from the nose cone into a body tube, or reorder body tubes (index 0 = front-most). The new parent must be a valid parent type for the component; use oprocket_list_component_types to check.",
      inputSchema: z.strictObject({
        rocket_id: rocketId,
        component_id: componentRef("Component to move"),
        new_parent_id: componentRef("New parent component").optional(),
        index: z.number().int().min(0).optional().describe("Position among the new parent's children (0 = front-most). Default: append at the end."),
      }),
      idempotent: true,
    },
    async ({ rocket_id, component_id, new_parent_id, index }, call) => {
      const before = await fetchRocket(call, rocket_id);
      const node = resolveComponent(before.tree, component_id);
      if (node.type === "Rocket") throw new ToolError("The rocket root cannot be moved.");
      const oldParent = parentOf(before.tree, node.id)!;
      const newParent = new_parent_id ? resolveComponent(before.tree, new_parent_id, "new_parent_id") : oldParent;
      const valid = validParentTypes(node.type);
      if (valid.length > 0 && !valid.includes(newParent.type)) throw new ToolError(invalidParentMessage(before.tree, node.type, newParent));
      if (flatten(node).some((x) => x.node.id === newParent.id)) {
        throw new ToolError("Cannot move a component into itself or one of its own children.");
      }
      const after = await call<RocketView>("component.move", {
        docId: rocket_id,
        id: node.id,
        newParentId: newParent.id,
        ...(index !== undefined ? { index } : {}),
      });
      const moved = findNode(after.tree, node.id)!;
      const configs = await fetchConfigs(call, rocket_id);
      return ok(
        `Moved ${nodeLabel(moved)} into ${nodeLabel(newParent)}${index !== undefined ? ` at index ${index}` : ""}.\n\n${stabilityDelta(before.summary, after.summary)}\n\n${treeText(after.tree, 0, moved.id)}`,
        {
          rocket_id,
          moved: { id: node.id, type: node.type, new_parent_id: newParent.id, index: index ?? null },
          summary: summaryData(after.summary, configs),
          tree: compactNode(after.tree, true),
        }
      );
    }
  );
}

function verdictOneLine(cal: number, hasMotors: boolean): string {
  const v = verdictOf(cal);
  const label = v === "ok" ? "OK (1-2 calibers)" : v === "unstable" ? "UNSTABLE (< 1 caliber)" : "OVERSTABLE (> 2 calibers)";
  return label + (hasMotors ? "" : " - no motor loaded yet");
}

function propertiesBlock(node: Node, showAll: boolean): { text: string; data: Record<string, unknown> } {
  const props = listableProps(node, showAll);
  const rows = props.map((p) => [
    p.name,
    p.kind,
    propText(p),
    p.readOnly ? "read-only" : p.options ? `one of ${p.options.join("|")}` : "",
  ]);
  const text =
    `Properties of ${nodeLabel(node)}${typeof node.absX === "number" ? ` (x=${short(node.absX, "length")}, length ${node.length !== undefined ? describe(node.length, "length") : "?"}, mass ${node.mass !== undefined ? short(node.mass, "mass") : "?"})` : ""}:\n` +
    mdTable(["name", "kind", "value", "notes"], rows) +
    `\n\nSet with oprocket_edit_component. Radii can also be set via '<x>Diameter' aliases. ${showAll ? "" : "(Read-only and rarely used properties hidden; pass show_all=true.)"}`;
  const data = {
    component: { id: node.id, type: node.type, name: node.name },
    properties: props.map((p) => ({
      name: p.name,
      label: p.label,
      kind: p.kind,
      value: propValue(p),
      read_only: p.readOnly,
      ...(p.options ? { options: p.options } : {}),
    })),
  };
  return { text, data };
}

