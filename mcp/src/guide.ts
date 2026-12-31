export const SERVER_INSTRUCTIONS = `OPRocket exposes OpenRocket's real simulation core (Barrowman aerodynamics, 6-DOF flight simulation, thrust-curve motors). Never estimate physics yourself: build the rocket, then call oprocket_stability / oprocket_run_simulation.
Workflow: oprocket_new_rocket (or oprocket_open_rocket / oprocket_list_examples) -> oprocket_add_component (NoseCone, BodyTube, fins, InnerTube motor mount, Parachute...) -> oprocket_find_motors + oprocket_assign_motor -> oprocket_stability (aim for 1-2 calibers) -> oprocket_create_simulation -> oprocket_run_simulation (pass random_seed) -> iterate with oprocket_edit_component / oprocket_sweep.
Units: bare numbers are SI (metres, kg, radians, seconds, m/s). You may pass strings with units anywhere: "25 mm", "1.5 in", "30 g", "2 oz", "45 deg", "10 mph", "100 ft". Positions are measured from the nose tip, increasing aft. Read oprocket://guide for details.`;

export const GUIDE_MD = `# OPRocket MCP guide

OPRocket runs **OpenRocket 24.12's own simulation core** (unmodified) in a Java sidecar. These tools let you design, edit and fly model rockets. All numbers come from the engine - do not guess them.

## Units
* **Bare numbers are SI**: metres, kilograms, seconds, radians, kelvin, pascal, m/s.
* Any numeric property/option also accepts a **string with a unit**: \`"25 mm"\`, \`"1.5 in"\`, \`"30 g"\`, \`"2 oz"\`, \`"45 deg"\`, \`"10 mph"\`, \`"100 ft"\`, \`"5 ft 3 in"\`, \`"1 1/2 in"\`, \`"20 C"\`.
  Supported: mm cm m km in ft yd mi | mg g kg oz lb | rad deg | m/s km/h mph ft/s kt | s ms min h | K C F | Pa kPa mbar bar psi atm | N·s.
* Outputs show SI plus a friendly unit, e.g. \`25 mm (0.9843 in)\`.
* Exceptions that are *degrees* by OpenRocket convention: simulation options \`launchLatitude\`, \`launchLongitude\`; the \`aoa_deg\` argument of oprocket_stability.

## Coordinates
* x is measured **from the nose tip, increasing toward the tail**. CG, CP, component positions (\`x\`, \`axialOffset\`) all use this.
* OpenRocket stores **radii**, not diameters. Edit with \`outerRadius\` or the alias \`outerDiameter\` (any \`<x>Diameter\` maps to \`<x>Radius\` = value / 2).
* Component order inside a stage defines the shape: nose cone first (index 0), then tubes/transitions toward the tail.

## Stability
Stability margin = (CP - CG) / reference diameter, in **calibers**. Rule of thumb: < 1 unstable/marginal, **1-2 good**, > 2 overstable (weathercocks). Always check with the motor loaded (CG shifts aft with motor mass). oprocket_get_rocket reports it at Mach 0.3; oprocket_stability lets you choose Mach/AOA.

## Typical workflow
1. \`oprocket_new_rocket\` (or \`oprocket_open_rocket\` an example: \`oprocket_list_examples\`).
2. \`oprocket_add_component\`: NoseCone, BodyTube (+ more tubes/Transition), TrapezoidFinSet on the lowest BodyTube, InnerTube (motor mount) inside it, Parachute + ShockCord inside a body tube. Use \`oprocket_list_component_types\` for valid parents.
3. \`oprocket_find_motors\` (filter by diameter/class) then \`oprocket_assign_motor\` into the InnerTube/BodyTube.
4. \`oprocket_stability\` - adjust fin span/chord/position (\`oprocket_edit_component\`) until the margin is 1-2 calibers.
5. \`oprocket_create_simulation\` then \`oprocket_run_simulation\` with \`options: {"randomSeed": 1}\` for reproducible wind. Check apogee, off-rod velocity (>= 15 m/s), ground-hit velocity (< ~6 m/s), warnings.
6. Explore trade-offs with \`oprocket_sweep\` (wind speed, rod angle, fin span, ...). Save with \`oprocket_save_rocket\`.

## Materials and recovery
Components with a material expose a \`material\` enum (options listed by \`oprocket_get_component_properties\`). Parachutes and streamers expose \`deployEvent\` (LAUNCH, EJECTION, APOGEE, ALTITUDE, LOWER_STAGE_SEPARATION, NEVER), \`deployAltitude\` (used with ALTITUDE) and \`deployDelay\`. Plugged motors (no ejection charge): \`oprocket_assign_motor\` with \`delay: "plugged"\`.

## Repeated parts, clusters, catalogue parts, staging
* \`instanceCount\` (via \`oprocket_edit_component\`) repeats launch lugs, rail buttons, rings, pods (PodSet) and boosters (ParallelStage); the tree shows \`×N instances\`. Fin sets use \`finCount\`. A motor mount cluster is \`cluster\` (single, double, 3-ring, 5-star, 9-grid, ...); motor thrust and mass scale with the cluster.
* \`comment\` on any component (and \`designer\`, \`revision\`, \`kitName\` on the rocket) are plain properties.
* Manufacturer catalogue parts: \`oprocket_list_presets\` then \`oprocket_apply_preset\` (e.g. an Estes BT-60 body tube) - dimensions come from the part.
* Freeform fins: \`oprocket_convert_fin_to_freeform\`, \`oprocket_get_fin_points\`, \`oprocket_set_fin_points\`.
* Multi-stage: \`oprocket_set_stage_separation\` (when a stage separates) and \`oprocket_set_motor_ignition\` (when a motor lights); \`oprocket_list_flight_configs\` shows both for every flight configuration.

## CAD (Onshape and others)
* \`oprocket_export_cad\` writes STEP (one named solid per component, millimetres, nose tip at the origin, rocket along +X unless \`axis\` says otherwise), STL, DXF/SVG flat profiles or a CSV parts table.
* \`oprocket_import_cad\` turns a STEP file or parts table into a new rocket. Parts are recognised by their **names** (\`NC_\` \`BT_\` \`TR_\` \`FIN_\` \`IT_\` \`CR_\` \`BH_\` \`MASS_\` ..., optional \`[key=value]\` hints) and measured from the geometry; unrecognised parts are listed, never dropped silently. Use \`preview_only\` first. Rules: \`oprocket_cad_naming_rules\` / resource \`oprocket://cad-rules\`.

## Ids
Tools return a \`rocket_id\` (e.g. \`doc-1\`), component ids (UUIDs; the first 8 characters or a unique component name are accepted) and simulation ids (\`sim-xxxxxxxx\`, or "Simulation 1", or the 1-based number).

## Safety
* Saving/exporting never overwrites an existing file unless \`overwrite=true\`; bundled examples are never overwritten.
* Edits are validated before being applied: an invalid property leaves the component unchanged.
* All engine access is serialised; one engine process is shared by the server.
`;
