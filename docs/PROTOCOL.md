# OPRocket engine protocol

The engine is a Java sidecar (`engine/`) that wraps the **real OpenRocket core (release-24.12)**. All physics
(Barrowman aerodynamics, mass/inertia, 6-DOF RK4 flight simulation, thrust-curve motors, atmosphere/wind models) is
OpenRocket's own code, unmodified (`vendor/openrocket`). The bridge only does I/O, introspection and JSON shaping.

Transport: newline-delimited JSON over stdin/stdout, UTF-8. Request `{"id":1,"method":"...","params":{...}}`,
response `{"id":1,"result":{...}}` or `{"id":1,"error":{"code":-32000,"message":"..."}}`. Requests are processed
sequentially. stderr = logs. Use `packages/engine-client` (`EngineClient.call(method, params)`).

**JSON is strict: `NaN`/`Infinity` never appear.** A value OpenRocket reports as NaN/Infinity (e.g. stability while the rocket
is still on the rod, a plugged motor's ejection delay) is sent as `null` - never as a made-up `0`. Treat `null` in a series as a gap.

**Units: everything is SI exactly as OpenRocket stores it** — metres, kg, seconds, radians, kelvin, pascal, m/s.
Exceptions: `launchLatitude`/`launchLongitude` options are degrees (OpenRocket convention); `aoaDeg` is degrees.
Positions along the rocket are measured from the rocket's nose tip (x grows aft).

## Methods
| method | params | result |
|---|---|---|
| `engine.info` | – | `{engine, openrocketVersion, bridgeVersion, java, units}` |
| `engine.shutdown` | – | `{}` then process exits |
| `doc.new` | – | `{docId, name, path, simulationCount}` |
| `doc.open` | `{path}` (.ork, also RockSim .rkt) | doc summary + `loadWarnings[]` |
| `doc.save` | `{docId, path?}` | `{path}` |
| `doc.close` / `doc.list` | `{docId}` / – | `{}` / `{documents[]}` |
| `rocket.get` | `{docId}` | `{docId, tree, summary}` (see below) |
| `component.catalog` | – | `{types:[{type, category, label}]}` addable component types |
| `component.add` | `{docId, type, parentId?, index?, properties?}` | `{id, docId, tree, summary}` (parent defaults to rocket root; throws if incompatible) |
| `component.remove` | `{docId, id}` | `{docId, tree, summary}` |
| `component.move` | `{docId, id, newParentId, index?}` | `{docId, tree, summary}` |
| `component.setProperties` | `{docId, id, properties:{name:value,...}}` | `{id, docId, tree, summary}` |
| `component.get` | `{docId, id}` | one node |
| `stability.compute` | `{docId, configId?, mach?, aoaDeg?}` | `{cpX, cnAlpha, launchCgX, burnoutCgX, launchMass, burnoutMass, marginCalibers, marginCalibersBurnout, marginPercentLength, referenceLength, components[], warnings[]}` |
| `config.list` / `config.create` / `config.select` | `{docId}` / `{docId}` / `{docId, configId}` | flight configurations (each with its assigned `motors[]` incl. ignition, and `separations[]`) |
| `config.setSeparation` | `{docId, configId, stageId, event?, delay?, altitude?}` | rocket.get shape + `config` (stage separation, see "Design features") |
| `component.presets` | `{docId, id, query?, manufacturer?, limit?, includeLegacy?}` | `{presets[], totalMatches, filteredOut, presetType, manufacturers[], current}` |
| `component.applyPreset` / `component.clearPreset` | `{docId, id, presetId}` / `{docId, id}` | rocket.get shape + `id` |
| `component.finPoints` | `{docId, id}` | `{id, type, freeform, points:[{x,y}]}` |
| `component.setFinPoints` | `{docId, id, points}` | rocket.get shape + `id` + `points` (freeform fins only; validated, atomic) |
| `component.convertToFreeform` | `{docId, id}` | rocket.get shape + `id` (the freeform set) + `oldId` |
| `motors.search` | `{query?, manufacturer?, diameterMm?, impulseClass?, minImpulseNs?, maxImpulseNs?, limit?}` | `{results:[motor sets], totalMatches}`; each set has `motors[]` (each has `digest`) |
| `motors.get` | `{digest}` | motor summary + `time[]`, `thrust[]` |
| `motors.assign` | `{docId, mountId, digest, configId?, delay?, ignitionEvent?, ignitionDelay?}` | `{docId, tree, summary}` (marks component as motor mount) |
| `motors.setIgnition` | `{docId, mountId, configId?, event?, delay?}` | rocket.get shape + `config` (motor + ejection delay preserved) |
| `motors.clear` | `{docId, mountId, configId?}` | `{docId, tree, summary}` |
| `sim.list` | `{docId}` | `{simulations:[{id,name,status,configId,configName,summary?}]}` |
| `sim.create` | `{docId, name?, configId?, options?}` | simulation brief |
| `sim.delete` | `{docId, simId}` | `{simulations}` |
| `sim.getOptions` / `sim.setOptions` | `{docId, simId, [options, name, configId]}` | `{options, schema?}` |
| `sim.run` | `{docId, simId, options?, variables?[], maxPoints?, series?}` | results (below) + `computeMillis` |
| `sim.results` | same as run params, without running | results |
| `sim.exportCsv` | `{docId, simId, path}` | `{path}` |

### Tree node
`{id, type (Java class name e.g. "NoseCone"), typeLabel, name, absX, absY, absZ, length, mass, totalMass, cg:{x,y,z,weight}, massOverridden,
motorMount?, instances?[{x,y,z,dx,dy,dz}], preset, geometry, properties[], children[]}`.
* `instances` is present **only when the component is drawn more than once** (fin count > 1, launch lug / rail button / ring count > 1,
  clusters, pods and boosters - also inherited from a repeated parent, e.g. a lug on a 3x pod set has 3 entries). `x,y,z` are the absolute
  positions (m) of every copy (x aft from the nose tip, y/z across the rocket axis); `dx,dy,dz` = that copy minus copy 0, i.e. the offsets
  to stamp a copy of the node's geometry at (geometry is always that of the first instance and never changes with the count).
* `preset` = `null`, or `{presetId, manufacturer, partNo, description, type}` when the component is based on a catalogue part.
`properties[]` is generated by reflection over OpenRocket's own getters/setters, so it exposes **every** editable parameter:
`{name, label, kind:"number"|"int"|"boolean"|"string"|"enum", value, readOnly, quantity?:"length"|"mass"|"angle"|"density"|..., options?[]}`.
Edit with `component.setProperties` using `name` as the key and an SI value (enums by constant name).
`geometry`: `{kind:"body", profile:[[x,r],...], length, foreRadius, aftRadius}` | `{kind:"fin", points:[[x,y],...], count, baseRotation, bodyRadius}` |
`{kind:"box", length, radius}` | `{kind:"none"}`; x is local to the component, add `absX`.

### Summary
`{name, configId, length, referenceLength, maxDiameter, stageCount, launchMass, burnoutMass, structureMass, launchCgX, burnoutCgX, hasMotors,
cpX, stabilityCalibers, stabilityCalibersBurnout, warnings[]}` (stability uses Mach 0.3, AOA 0 like the OpenRocket GUI).

### Simulation results
`{simulation, summary:{maxAltitude, maxVelocity, maxAcceleration, maxMach, timeToApogee, flightTime, groundHitVelocity,
launchRodVelocity, deploymentVelocity, optimumDelay}, warnings[], branches:[{name, points, events:[{type,label,time,source?}],
variables:[{key,name,symbol,unit}], data:{key:[...]}}]}`. One branch per stage-separation branch. Series are uniformly
down-sampled to `maxPoints` (default 800; the last point is always kept). Variable keys are the lower-snake-case of the
OpenRocket variable name, e.g. `time`, `altitude`, `vertical_velocity`, `mach_number`, `thrust`, `stability_margin_calibers`.

### Simulation options (`sim.setOptions`, SI/radians)
`launchRodLength, launchRodAngle, launchRodDirection, launchIntoWind, windSpeedAverage, windSpeedDeviation,
windTurbulenceIntensity, windDirection, launchAltitude, launchLatitude(deg), launchLongitude(deg), iSAAtmosphere,
launchTemperature(K), launchPressure(Pa), timeStep, maxSimulationTime, maximumStepAngle, randomSeed` — use `sim.getOptions` for
the authoritative list. Wind is a seeded pink-noise model: **fix `randomSeed` for reproducible results** (see below).

### Extra editable properties (beyond plain getters/setters)
* `material` (enum, options = OpenRocket's material database for that component type) on any component that has one.
* Recovery devices: `deployEvent` (enum), `deployAltitude` (m above ground), `deployDelay` (s) - applied to the selected
  flight configuration (or the default one, which covers all configurations that do not override it).
* Simulation options: `windSpeedAverage, windSpeedDeviation, windTurbulenceIntensity, windDirection` (read/write the average
  wind model without changing the wind-model type as OpenRocket's deprecated getters would).

### Edits are atomic and idempotent
`component.add` / `component.setProperties` / `sim.setOptions` validate every property name and value first (unknown or read-only
property, bad enum value -> `-32602`, nothing changed). Values equal to the current value are skipped (OpenRocket setters have side
effects such as switching off an "automatic" flag even for an identical value). If a setter itself rejects a value, already-applied
properties are rolled back (`-32004`). A failed `component.add` leaves the design untouched.

Consequence: writing the *current* value of an automatic dimension (e.g. `outerRadius` equal to its auto value) does **not** pin it.
To switch automatic sizing off send `outerRadiusAutomatic:false` (together with the value if you want to change it).

### Motors
`delay` in `motors.assign`: seconds, or `null` / `"plugged"` / any value >= 900 for a plugged motor (no ejection charge).
`config.list` reports `delay: null, plugged: true` for those. A new rocket already has one real flight configuration, and
`motors.assign`/`motors.clear` without `configId` use the selected one (creating it if none exists).

### Reproducible turbulence
OpenRocket seeds its pink-noise wind generator once, at construction. Passing `randomSeed` in `sim.run`/`sim.setOptions`
re-seeds that same generator, so **identical design + options + `randomSeed` give bit-identical flights**; different seeds give
different turbulence realizations. (Without it every load draws a fresh realization, exactly like OpenRocket.)

### Design features (instances, clusters, comments, presets, freeform fins, staging, ignition)

**Colour** - every component has a writable string property `color`: `"#rrggbb"` or `""` (no colour of its own). It is OpenRocket's own
component *appearance* paint, so it is saved in the `.ork` and shown by OpenRocket as well; shine and texture are preserved. It has no
effect on flight results.

All of these use OpenRocket's own objects (`Instanceable`, `ClusterConfiguration`, `ComponentPreset`, `FreeformFinSet`,
`StageSeparationConfiguration`, `MotorConfiguration`); nothing is re-implemented. Edits are atomic like every other edit.

**Instance counts** - property `instanceCount` (`kind:"int"`, writable, integer 1..1000) on every component that repeats itself:
`LaunchLug`, `RailButton`, `CenteringRing`, `Bulkhead`, `PodSet` (number of pods), `ParallelStage` (number of boosters).
`InnerTube` reports `instanceCount` **read-only** (it follows its cluster, see below). Fin sets do not get a duplicate: use `finCount`.
`TubeCoupler`, `EngineBlock`, nose cones, tubes, etc. cannot be repeated and have no `instanceCount`.
Related plain properties (already exposed through reflection): `instanceSeparation` (m, lugs / rail buttons / rings),
`angleOffset` (rad), `angleMethod`, `radiusMethod`, `radiusOffset` (m) for pods, boosters, tube fins, lugs and rail buttons.
A bad count (0, negative, fractional, > 1000, not a number) is rejected with `-32602` and nothing in the same call is applied.

**Cluster** - `InnerTube` property `cluster` (`kind:"enum"`, writable). Options (OpenRocket's `ClusterConfiguration.CONFIGURATIONS`):
`single, double, 3-row, 4-row, 3-ring, 4-ring, 5-ring, 6-ring, 3-star, 4-star, 5-star, 6-star, 9-grid, 9-star`. `clusterScale`,
`clusterRotation` stay as they were. The motor thrust/mass and `config.list` `motorCount` follow the cluster size.

**Comments** - `comment` (`kind:"string"`, writable) on every component including the Rocket root. The Rocket root also has the
writable strings `designer`, `revision`, `kitName`. All of them persist in the `.ork`.

**More plain properties** - material-typed properties other than `material` are enum properties with the material database as
`options`: `filletMaterial` (fin sets), `lineMaterial` (parachutes).

**Presets (catalogue parts)** - the preset type is the one OpenRocket reports for the component (`BODY_TUBE` for body tubes, inner
tubes and tube fins; `NOSE_CONE`, `TRANSITION`, `TUBE_COUPLER`, `BULK_HEAD`, `CENTERING_RING`, `ENGINE_BLOCK`, `LAUNCH_LUG`,
`RAIL_BUTTON`, `STREAMER`, `PARACHUTE`). Components without a catalogue (fin sets, stages, mass components...) fail with `-32004`.
```
component.presets {docId, id, query?, manufacturer?, limit? (1..1000, default 50), includeLegacy? (default false)}
 -> {presets:[{presetId, manufacturer, partNo, description, type, legacy, <dimensions...>}],
     totalMatches, filteredOut, presetType, manufacturers:["Estes",...], current: {presetId,...}|null}
```
`query` = whitespace separated words that must all occur (case-insensitive) in manufacturer + partNo + description; `manufacturer` is a
case-insensitive substring filter. `manufacturers` lists every manufacturer of that preset type (unfiltered, for a drop-down).
`totalMatches` counts all matches; the returned page only contains presets that can really be loaded into this component class
(`filteredOut` = page entries dropped because loading them failed; 0 for the bundled database). Dimension keys are present only when the
catalogue part defines them, all lengths in metres, mass in kg: `outerDiameter, innerDiameter, length, thickness, diameter,
foreOuterDiameter, aftOuterDiameter, foreShoulderDiameter/Length, aftShoulderDiameter/Length, width, height, baseHeight, flangeHeight,
screwHeight, mass, screwMass, nutMass, dragCoefficient, spillDia, surfaceArea, sides, lineCount, lineLength, packedLength, packedDiameter`, the boolean `filled` plus the
strings/enums `shape` (nose cones / transitions), `material`, `lineMaterial`, `finish`, `canopyShape`.
**`presetId` is OpenRocket's own `ComponentPreset.getDigest()`** (MD5 of the part's data): stable between runs and engine restarts,
identical to the digest the core writes into saved files.
```
component.applyPreset {docId, id, presetId} -> rocket.get shape + {id}
component.clearPreset {docId, id}           -> rocket.get shape + {id}     (keeps the dimensions, drops the link)
```
`applyPreset` calls `RocketComponent.loadPreset(preset)` exactly like the Swing preset combo box (dimensions, material, mass...). Unknown
or wrong-type `presetId` -> `-32602`; nothing changes. As in OpenRocket, editing a defining dimension (e.g. the diameter) drops the
preset link by itself (`node.preset` becomes `null`); editing e.g. the length does not.

**Freeform fins** - points are metres in the fin's own frame: `x` runs aft along the root chord starting at the first point (always
(0,0)), `y` is the distance out from the body surface (this is `FinSet.getFinPoints()`; the same array as `geometry.points`).
```
component.finPoints {docId, id}  (any FinSet) -> {id, type, freeform:boolean, points:[{x,y},...]}
component.setFinPoints {docId, id, points:[{x,y}|[x,y],...]}  (FreeformFinSet only) -> rocket.get shape + {id, points}
component.convertToFreeform {docId, id}  (TrapezoidFinSet / EllipticalFinSet) -> rocket.get shape + {id, oldId}
```
`setFinPoints` rules (violations -> `-32602` with the reason, the design is unchanged, the previous points are restored):
at least 3 finite points, all |x|,|y| <= 2.5 m, last point aft of the first (positive root chord), no two non-adjacent outline
segments may touch (same test as `FreeformFinSet.intersects()`), array/pair elements must be numeric. OpenRocket then applies its own
clamps (first point moved to the origin, interior points kept outside the body, last point snapped to the body); the returned
`points` are what is stored. `setFinPoints` on a non-freeform set -> `-32602` ("convert it with component.convertToFreeform first").
`convertToFreeform` replaces the component in place (`FreeformFinSet.convertFinSet`): same parent, index, position, fin count, outline;
OpenRocket keeps the component id (so `id == oldId`; read `id` anyway). Already freeform -> `-32004`.

**Stage separation** - `config.list` result:
```
{configs:[{id, name, nameOverridden, nameRaw, hasMotors, selected,
           motors:[{mountId, mountComponentId, mountName, motor, digest?, delay|null, plugged, motorCount,
                    ignitionEvent, ignitionDelay, ignitionOverridden, ignitionOptions:[...]}],
           separations:[{stageId, stageName, stageNumber, parallel, event, delay, altitude, eventOptions:[...]}]}],
 ignitionLabels:{AUTOMATIC:"<display text>",...}, separationEventLabels:{UPPER_IGNITION:"<display text>",...}}
```
`separations` has one entry per stage above the first (boosters/`ParallelStage` included; `parallel:true`) for **that flight
configuration** (an upper stage can separate differently in each configuration). `event` is a `StageSeparationConfiguration.SeparationEvent`
name: `LAUNCH, IGNITION, BURNOUT, EJECTION, UPPER_IGNITION, ALTITUDE_ASCENDING, APOGEE, ALTITUDE_DESCENDING, NEVER` (`eventOptions` lists
them); `delay` seconds after the event; `altitude` metres, used only by the `ALTITUDE_*` events. `*Labels` give the human readable
(translated) text of every enum constant.
```
config.setSeparation {docId, configId, stageId, event?, delay?, altitude?} -> rocket.get shape + {config: <config.list entry>}
```
Only the given fields change (at least one is required). Like OpenRocket's dialog it never edits the shared default: the stage gets
its own override for `configId`, other configurations are untouched; `NEVER` forces `delay` to 0. Errors `-32602`: unknown event, delay < 0
or not finite, `stageId` is not a stage above the first, nothing to change; `-32005`: unknown `configId`.

**Motor ignition** - see the `motors[]` fields above. `ignitionEvent` is an `IgnitionEvent` name: `AUTOMATIC` (launch for the first stage,
the upper-stage rule otherwise), `LAUNCH`, `EJECTION_CHARGE`, `BURNOUT`, `NEVER`; `ignitionDelay` seconds; `ignitionOverridden` is true once
a value was set explicitly.
```
motors.assign {..., ignitionEvent?, ignitionDelay?}   (optional, validated before anything changes)
motors.setIgnition {docId, mountId, configId?, event?, delay?} -> rocket.get shape + {config: <config.list entry>}
```
`setIgnition` keeps the assigned motor and its ejection delay (plugged stays plugged) and only changes the ignition; at least one of
`event`/`delay` is required. `-32004`: the component is not a motor mount or no motor is assigned there in that configuration; `-32602`:
bad event / delay. `motors.assign` over an existing motor keeps the previous ignition choice unless `ignitionEvent`/`ignitionDelay`
are given (a new motor does not silently reset it). `configId` defaults to the selected configuration.

### Errors
`-32601` unknown method, `-32602` bad params / unknown property / invalid enum, `-32000` generic engine/OpenRocket failure, `-32001` no such sim, `-32002` no such
component, `-32004` invalid edit (incompatible parent, no presets for this type, no motor assigned...), `-32005` no such flight configuration, `-32006` unknown motor, `-32007` simulation not run.
