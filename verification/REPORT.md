# OPRocket engine verification report

Generated 2026-12-31T06:07:33.905Z from a real run of `npm test` (node v22.16.0); every number below is read from `verification/results/*.rows.json`.
Question answered: **are the numbers the OPRocket engine returns the numbers OpenRocket 24.12 itself produces, and does the bridge/editing layer distort designs?**

## 1. Verdict and counts

| Layer | tests ok / total | failing tests | checks | pass | fail | info |
|---|---|---|---|---|---|---|
| A  Bridge fidelity vs independent reference harness | 17/17 | - | 6557 | 6540 | 0 | 17 |
| B  Stored-results regression | 17/17 | - | 2297 | 1800 | 0 | 497 |
| C  Analytical / physical / editing | 41/41 | - | 1141 | 1000 | 0 | 141 |
| D  Units & conventions | 56/56 | - | 1332 | 1310 | 0 | 22 |
| E  Regression tests for the engine fixes (bugs 1-8) | 16/16 | - | 167 | 167 | 0 | 0 |
| F  Design features (instances, clusters, comments, presets, freeform fins, staging, ignition) | 9/9 | - | 424 | 424 | 0 | 0 |

Total: 161/161 tests pass, 0 fail (0 of them deliberately encode a known bridge bug, see section 7). Wall time 315 s.

Reading guide: *tests* are node:test cases (one per example / property class); *checks* are individual numeric or structural comparisons (each row in the tables). "info" rows record facts without pass/fail.

## 2. Every failing check

None.

## 3. Layer A: bridge fidelity (strict)

Oracle: `verification/reference-harness/` is a separate Gradle project that uses ONLY the OpenRocket core API (no code shared with `engine/`). It loads every `examples/*.ork`, computes stability/masses and runs every simulation. The engine is driven through the real JSON-RPC client and the two are compared.
Tolerance: **bit-identical expected**; pass limit is 1e-9 relative (or 1e-12 absolute) which only guards the JSON text round-trip of doubles. Wind is made deterministic for the comparison (turbulence intensity 0, `randomSeed` 12345) because with the stored σ=0.2 m/s wind every load draws a new realization (see Layer B).

| group | checks | pass | fail | worst rel. error | tolerance(s) | why |
|---|---|---|---|---|---|---|
| load | 68 | 68 | 0 | - | exact |  |
| stability | 815 | 815 | 0 | 0 | rel 1e-9 or abs 1e-12; exact | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| mass | 410 | 410 | 0 | 0 | exact; rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim | 197 | 197 | 0 | - | exact |  |
| sim-stored | 1627 | 1627 | 0 | 0 | exact; rel 1e-9 or abs 1e-12; abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only / BUG: Bridge.simResultsObj adds fd.getWarningSet() AND s.getSimulatedWarnings() which are the same set => every warning appears twice |
| options | 1020 | 1020 | 0 | 0 | rel 1e-9 or abs 1e-12; exact | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run | 1627 | 1627 | 0 | 0 | exact; rel 1e-9 or abs 1e-12; abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only / BUG: Bridge.simResultsObj adds fd.getWarningSet() AND s.getSimulatedWarnings() which are the same set => every warning appears twice |
| determinism | 180 | 180 | 0 | 0 | 0 (bit-identical) | oracle self-consistency |
| downsample | 596 | 596 | 0 | 0 | exact; 0 (bit-identical) |  |
| nan-mapping | 17 | 0 | 0 | - | 0 (bit-identical) | reference NaN == engine null in every one of these (checked above); previously mapped to 0 |

Per example:

| example | checks | pass | fail | worst rel. error (numeric) | NaN series samples (reference NaN == engine null) |
|---|---|---|---|---|---|
| 3D printable nose cone and fins.ork | 476 | 475 | 0 | 0 | 27490 |
| A simple model rocket.ork | 473 | 472 | 0 | 0 | 33418 |
| ARC payload rocket.ork | 175 | 174 | 0 | 0 | 22468 |
| Airstart timing.ork | 478 | 477 | 0 | 0 | 33654 |
| Base drag hack (short-wide).ork | 307 | 306 | 0 | 0 | 18990 |
| Chute release.ork | 220 | 219 | 0 | 0 | 9728 |
| Clustered motors.ork | 477 | 476 | 0 | 0 | 18230 |
| Deployable payload.ork | 621 | 620 | 0 | 0 | 50848 |
| Dual parachute deployment.ork | 565 | 564 | 0 | 0 | 39968 |
| Parallel booster staging.ork | 261 | 260 | 0 | 0 | 38374 |
| Pods--airframes and winglets.ork | 484 | 483 | 0 | 0 | 21354 |
| Pods--powered with recovery deployment.ork | 486 | 485 | 0 | 0 | 25364 |
| Simulation extensions.ork | 294 | 293 | 0 | 0 | 28170 |
| Simulation scripting.ork | 294 | 293 | 0 | 0 | 27438 |
| Three stage low power rocket.ork | 498 | 497 | 0 | 0 | 53166 |
| Tube fin rocket.ork | 129 | 128 | 0 | 0 | 8542 |
| Two stage high power rocket.ork | 319 | 318 | 0 | 0 | 13504 |

Sample of the static-stability comparison (CP/CG/CNα, expected = reference harness, actual = engine):

| item | quantity | expected | actual | rel. err | status |
|---|---|---|---|---|---|
| 3D printable nose cone and fins.ork cfg [A8-3] | cpX | 0.260849750078 | 0.260849750078 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | cnAlpha | 12.1258076384 | 12.1258076384 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | launchCgX | 0.233852135326 | 0.233852135326 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | burnoutCgX | 0.230679590853 | 0.230679590853 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | launchMass | 0.0737696042539 | 0.0737696042539 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | burnoutMass | 0.0704696042539 | 0.0704696042539 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | referenceLength | 0.0247904 | 0.0247904 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | marginCalibers | 1.08903506003 | 1.08903506003 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | marginCalibersBurnout | 1.21700977895 | 1.21700977895 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [A8-3] | marginPercentLength | 7.62644484523 | 7.62644484523 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [B6-4] | cpX | 0.260849750078 | 0.260849750078 | 0 | PASS |
| 3D printable nose cone and fins.ork cfg [B6-4] | cnAlpha | 12.1258076384 | 12.1258076384 | 0 | PASS |

Aggregated over every example and simulation (expected = reference harness, actual = engine); rel. err 0 means bit-identical:

| check | n | pass | fail | info | worst rel. err | tolerance | why |
|---|---|---|---|---|---|---|---|
| stability \| cpX | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| cnAlpha | 56 | 56 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| launchCgX | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| burnoutCgX | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| launchMass | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| burnoutMass | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| referenceLength | 73 | 73 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| marginCalibers | 56 | 56 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| marginCalibersBurnout | 56 | 56 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| marginPercentLength | 56 | 56 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| stage count | 17 | 17 | 0 | 0 | - | exact |  |
| stability \| selected config id | 17 | 17 | 0 | 0 | - | exact |  |
| stability \| structureMass | 17 | 17 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| stabilityCalibers | 17 | 17 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| stabilityCalibersBurnout | 17 | 17 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| length | 17 | 17 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| stability \| hasMotors | 17 | 17 | 0 | 0 | - | exact |  |
| stability \| default stability.compute == Mach#/AOA# | 34 | 34 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| mass \| component count | 17 | 17 | 0 | 0 | - | exact |  |
| mass \| #D printable nose cone and fins type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer type | 13 | 13 | 0 | 0 | - | exact |  |
| mass \| Printable nose cone type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Screw Eye type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Paper Body Tube -- DO NOT PRINT type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Parachute type | 4 | 4 | 0 | 0 | - | exact |  |
| mass \| Shock cord type | 10 | 10 | 0 | 0 | - | exact |  |
| mass \| Wadding type | 6 | 6 | 0 | 0 | - | exact |  |
| mass \| Printable Fin Can and Motor Mount type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Launch lug type | 7 | 7 | 0 | 0 | - | exact |  |
| mass \| Trapezoidal fin set type | 8 | 8 | 0 | 0 | - | exact |  |
| mass \| Centering ring type | 28 | 28 | 0 | 0 | - | exact |  |
| mass \| Inner Tube type | 13 | 13 | 0 | 0 | - | exact |  |
| mass \| Engine block type | 5 | 5 | 0 | 0 | - | exact |  |
| mass \| Tube Coupler type | 14 | 14 | 0 | 0 | - | exact |  |
| mass \| component length/mass/CG/position max rel err over # components | 17 | 17 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim \| simulation count | 17 | 17 | 0 | 0 | - | exact |  |
| sim \| name | 60 | 60 | 0 | 0 | - | exact |  |
| sim \| configId | 60 | 60 | 0 | 0 | - | exact |  |
| sim \| status before run | 60 | 60 | 0 | 0 | - | exact |  |
| sim-stored \| branch count | 60 | 60 | 0 | 0 | - | exact |  |
| sim-stored \| maxAltitude | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| maxVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| maxAcceleration | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| maxMach | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| timeToApogee | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| flightTime | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| groundHitVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| launchRodVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| deploymentVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| optimumDelay | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-stored \| warnings | 60 | 60 | 0 | 0 | - | exact |  |
| sim-stored \| warnings not duplicated | 60 | 60 | 0 | 0 | - | exact | BUG: Bridge.simResultsObj adds fd.getWarningSet() AND s.getSimulatedWarnings() which are the same set => every warning appears twice |
| sim-stored \| branch name | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| event count | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| event type sequence | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| event times | 77 | 77 | 0 | 0 | 0 | abs 1e-12 |  |
| sim-stored \| event source names | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| event labels | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| variable keys unique after key mangling | 77 | 77 | 0 | 0 | - | exact | Two OpenRocket variables mapping to the same bridge key would silently overwrite each other |
| sim-stored \| variable key set | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| branch point count | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| series lengths/metadata match for every variable | 77 | 77 | 0 | 0 | - | exact |  |
| sim-stored \| series max rel err over # vars x # samples | 77 | 77 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchRodLength | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchRodAngle | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchRodDirection | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| windSpeedAverage | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| windSpeedDeviation | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| windTurbulenceIntensity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| windDirection | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchAltitude | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchLatitude | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchLongitude | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| timeStep | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| maxSimulationTime | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| maximumStepAngle | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| options \| launchIntoWind | 60 | 60 | 0 | 0 | - | exact |  |
| options \| windModelType | 60 | 60 | 0 | 0 | - | exact |  |
| options \| geodeticComputation | 60 | 60 | 0 | 0 | - | exact |  |
| options \| windSpeedDeviation after windTurbulenceIntensity=# | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| branch count | 60 | 60 | 0 | 0 | - | exact |  |
| sim-run \| maxAltitude | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| maxVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| maxAcceleration | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| maxMach | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| timeToApogee | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| flightTime | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| groundHitVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| launchRodVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| deploymentVelocity | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| optimumDelay | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| sim-run \| warnings | 60 | 60 | 0 | 0 | - | exact |  |
| sim-run \| warnings not duplicated | 60 | 60 | 0 | 0 | - | exact | BUG: Bridge.simResultsObj adds fd.getWarningSet() AND s.getSimulatedWarnings() which are the same set => every warning appears twice |
| sim-run \| branch name | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| event count | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| event type sequence | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| event times | 77 | 77 | 0 | 0 | 0 | abs 1e-12 |  |
| sim-run \| event source names | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| event labels | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| variable keys unique after key mangling | 77 | 77 | 0 | 0 | - | exact | Two OpenRocket variables mapping to the same bridge key would silently overwrite each other |
| sim-run \| variable key set | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| branch point count | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| series lengths/metadata match for every variable | 77 | 77 | 0 | 0 | - | exact |  |
| sim-run \| series max rel err over # vars x # samples | 77 | 77 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 | bit-identical expected; 1e-9 rel guards JSON text round-trip only |
| determinism \| rerun maxAltitude == first run | 60 | 60 | 0 | 0 | 0 | 0 (bit-identical) |  |
| determinism \| rerun flightTime == first run | 60 | 60 | 0 | 0 | 0 | 0 (bit-identical) |  |
| determinism \| reference rerun maxAltitude == reference first run | 60 | 60 | 0 | 0 | 0 | 0 (bit-identical) | oracle self-consistency |
| downsample \| points are exact samples of full series, last kept | 149 | 149 | 0 | 0 | - | exact |  |
| downsample \| kept<=maxPoints+# and last sample == final sample | 149 | 149 | 0 | 0 | - | exact |  |
| downsample \| reported points == full length | 149 | 149 | 0 | 0 | 0 | 0 (bit-identical) |  |
| downsample \| events unaffected by down-sampling | 149 | 149 | 0 | 0 | - | exact |  |
| mass \| A simple model rocket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Nose cone type | 11 | 11 | 0 | 0 | - | exact |  |
| mass \| Body tube type | 23 | 23 | 0 | 0 | - | exact |  |
| mass \| ARC payload rocket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Payload type | 4 | 4 | 0 | 0 | - | exact |  |
| mass \| Mass component type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Tube coupler type | 11 | 11 | 0 | 0 | - | exact |  |
| mass \| Bulkhead type | 20 | 20 | 0 | 0 | - | exact |  |
| mass \| Elliptical #-Gore #" Parachute type | 5 | 5 | 0 | 0 | - | exact |  |
| mass \| Booster stage type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Trapezoidal fin set ## type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Airstart timing type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| AV Bay type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| electronics type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| #mm center type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| #mm airstart type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Base drag hack type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Nose Cone type | 8 | 8 | 0 | 0 | - | exact |  |
| mass \| Tungsten .# oz Nose Weight type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Body Tube type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Shock Cord type | 7 | 7 | 0 | 0 | - | exact |  |
| mass \| #" Mylar Parachute type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| #" Nomex Blanket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Launch Lug type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Freeform Fiin Set type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Centering Ring type | 19 | 19 | 0 | 0 | - | exact |  |
| mass \| #mm Motor Mount Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Engine Block type | 6 | 6 | 0 | 0 | - | exact |  |
| mass \| Engine Adapter type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Base-Drag Hack Transition type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Chute release type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Reefed Parachute type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Opened Elliptical Parachute type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Rail Button type | 7 | 7 | 0 | 0 | - | exact |  |
| mass \| Clustered motors type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Clustered Inner Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pressure distribution tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Elliptical fin set type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Deployable Payload Example type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Deployable Payload type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Parachute, plastic, preassembled, # in., PN # type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Booster type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Parachute kit, plastic, # in., PN # type | 4 | 4 | 0 | 0 | - | exact |  |
| mass \| Dual parachute deployment type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Apex #" Drouge Parachute type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Parallel booster staging type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Mass Component type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Booster Set type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster Body Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Trapezoidal Fin Set type | 5 | 5 | 0 | 0 | - | exact |  |
| mass \| Booster Motor Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Parachute, # in., nylon, # lines type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pods--airframes and winglets type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Cockpit type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Airframe type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Wings type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Wing pods type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pod nose type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pod body type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pod tail type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Vertical stabilizer type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Horizontal stab pod type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Horizontal stabilizer type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Left ventral fin type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Right ventral fin type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| #mm Motor mount type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Forward centering ring type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Aft centering ring type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Pods--powered with recovery deployment type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Body Tube ST-# type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| main Strake Trapezoidal Fin Set ## type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| main Strake Trapezoidal Fin Set ##R type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| main Strake Trapezoidal Fin Set ##L type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Motor Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Main Trapezoidal Fin Set ## type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Main Trapezoidal Fin Set ##R type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Main Trapezoidal Fin Set ##L type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster Main Motor Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Fin Spike Pod Set type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Side Motor Tube type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Engine Strake Freeform # Fin Set type | 3 | 3 | 0 | 0 | - | exact |  |
| mass \| Fin Spikes type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Phantom Engine Strake Transition type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Engine Strake Body Tube type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Simulation extensions type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Primary stage type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Nose cone payload type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Main parachute type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| CONTROL type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Drogue parachute type | 2 | 2 | 0 | 0 | - | exact |  |
| mass \| Main fin set ## type | 6 | 6 | 0 | 0 | - | exact |  |
| mass \| Simulation scripting type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Three stage low power rocket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Freeform fin set type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Tube fin rocket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Tube fin set type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Two stage high power rocket type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Payload Bay type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Forward Airframe type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Main type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Switch Band type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Aft Airframe type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Drogue type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Fin Section type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Sustainer Motor Mount type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Interstage type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster airframe type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster Chute type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster fin section type | 1 | 1 | 0 | 0 | - | exact |  |
| mass \| Booster motor mount type | 1 | 1 | 0 | 0 | - | exact |  |

NaN handling: 470706 series samples are NaN/Inf in OpenRocket (stability, CP, CG while on the rod, ...); in every one of them the engine reports null (never 0) - asserted per sample in Layer A and E3.

## 4. Layer B: stored flight data in the .ork files vs re-simulation

Every example stores one flight (summary attributes + full time series). The brief expected re-simulation to deviate by 0.1–0.4 %. **Explanation (measured, not assumed):** the .ork does not store the random seed and all 17 examples use turbulent wind (σ = 0.2 m/s, intensity 0.1). `PinkNoiseWindModel`'s generator is seeded at construction (not by `randomSeed`), so every load/run draws a NEW wind realization. The stored flight is one sample of that distribution, the re-simulation another. Evidence: (1) wind-insensitive quantities (launch-rod velocity, ignition/liftoff/burnout times, max acceleration) agree with the stored data to display precision; (2) the stored value lies within the spread of an ensemble of fresh engine runs; (3) the engine ensemble mean equals the independent reference ensemble mean (B3). No behaviour attributable to a core version difference was found (B4).

| group | checks | pass | fail | tolerance | why |
|---|---|---|---|---|---|
| provenance | 17 | 0 | 0 | 0 (bit-identical) | creator of the saved file (not necessarily the version that produced the stored flight data) |
| B1 loader fidelity | 480 | 480 | 0 | abs 0.0006; abs 0.02 | XML stores 3 decimals / OpenRocket core recomputes timeToApogee from the stored branch on load (same in the independent reference: A-layer proves engine==reference) |
| B2 stored vs re-sim | 480 | 480 | 0 | rel 0.01 or 3σ; rel 0.02 or 3σ; rel 0.015 or 3σ; rel 0.025 or 3σ | within documented 1.0% tolerance and within 3 sigma of the wind ensemble / within documented 2.0% tolerance and within 3 sigma of the wind ensemble |
| B3 engine vs oracle | 480 | 480 | 0 | exact |  |
| B2 detail | 480 | 0 | 0 | 0 (bit-identical) |  |
| B4 version drift | 360 | 360 | 0 | abs 0.05; rel 0.005 or abs 0.0006; exact; abs 0.04 | event times are quantized to the simulation time step; wind realization shifts them by < 1 step / wind dependent only through the first 0.1 s |

B2: stored value vs mean of fresh engine runs (tolerance: documented per quantity: maxAltitude 1%, maxVelocity 1%, maxAcceleration 2%, maxMach 1%, timeToApogee 1.5%, flightTime 2.5%, groundHitVelocity 5%, launchRodVelocity 0.5%; also passes if within 3σ of the ensemble).

| check | n | pass | fail | info | worst rel. err | tolerance | why |
|---|---|---|---|---|---|---|---|
| B2 stored vs re-sim \| maxAltitude: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.00728732 | rel 0.01 or 3σ | within documented 1.0% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| maxVelocity: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.00118868 | rel 0.01 or 3σ | within documented 1.0% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| maxAcceleration: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.0792014 | rel 0.02 or 3σ | within documented 2.0% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| maxMach: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.00574437 | rel 0.01 or 3σ | within documented 1.0% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| timeToApogee: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.00677428 | rel 0.015 or 3σ | within documented 1.5% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| flightTime: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.0116068 | rel 0.025 or 3σ | within documented 2.5% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| groundHitVelocity: stored vs engine mean of # | 60 | 60 | 0 | 0 | 0.0350457 | rel 0.05 or 3σ | within documented 5.0% tolerance and within 3 sigma of the wind ensemble |
| B2 stored vs re-sim \| launchRodVelocity: stored vs engine mean of # | 60 | 60 | 0 | 0 | 2.99890e-4 | rel 0.005 or 3σ | within documented 0.5% tolerance and within 3 sigma of the wind ensemble |

B2 per simulation (stored value, mean of the fresh engine ensemble, relative deviation, ensemble σ):

| simulation | maxAltitude stored | maxAltitude mean | maxAltitude dev (σ%) | maxVelocity stored | maxVelocity mean | maxVelocity dev (σ%) | timeToApogee stored | timeToApogee mean | timeToApogee dev (σ%) | flightTime stored | flightTime mean | flightTime dev (σ%) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3D printable nose cone and fins / sim[0] "Simulation 1" | 38.733 | 38.68193 | 0.13% (0.12) | 24.764 | 24.75632 | 0.03% (0.04) | 3.085 | 3.083733 | 0.04% (0.06) | 12.194 | 12.18062 | 0.11% (0.11) |
| 3D printable nose cone and fins / sim[1] "Simulation 2" | 112.011 | 112.1658 | 0.14% (0.11) | 48.501 | 48.53513 | 0.07% (0.04) | 4.912 | 4.914845 | 0.06% (0.05) | 31.135 | 31.16747 | 0.10% (0.10) |
| 3D printable nose cone and fins / sim[2] "Simulation 3 - too short delay" | 243.099 | 243.0911 | 0.00% (0.06) | 83.142 | 83.15593 | 0.02% (0.02) | 5.431 | 5.429087 | 0.04% (0.03) | 61.931 | 61.92895 | 0.00% (0.05) |
| 3D printable nose cone and fins / sim[3] "Simulation 4" | 271.985 | 271.9023 | 0.03% (0.10) | 83.16 | 83.15263 | 0.01% (0.02) | 7.184 | 7.183517 | 0.01% (0.06) | 70.339 | 70.3214 | 0.03% (0.09) |
| 3D printable nose cone and fins / sim[4] "Simulation 5" | 272.559 | 272.6052 | 0.02% (0.07) | 83.143 | 83.14744 | 0.01% (0.02) | 7.443 | 7.427708 | 0.21% (0.07) | 69.76 | 69.76158 | 0.00% (0.07) |
| A simple model rocket / sim[0] "Simulation 1" | 50.59 | 50.56943 | 0.04% (0.10) | 29.249 | 29.23852 | 0.04% (0.05) | 3.481 | 3.462705 | 0.53% (0.52) | 15.888 | 15.88305 | 0.03% (0.05) |
| A simple model rocket / sim[1] "Simulation 2" | 135.071 | 135.3771 | 0.23% (0.16) | 53.178 | 53.22626 | 0.09% (0.05) | 5.265 | 5.26921 | 0.08% (0.06) | 37.935 | 38.00897 | 0.19% (0.14) |
| A simple model rocket / sim[2] "Simulation 3 - too short delay" | 278.656 | 278.6711 | 0.01% (0.07) | 95.284 | 95.29893 | 0.02% (0.02) | 5.419 | 5.419738 | 0.01% (0.03) | 72.605 | 72.61203 | 0.01% (0.07) |
| A simple model rocket / sim[3] "Simulation 4" | 316.583 | 316.6456 | 0.02% (0.13) | 95.282 | 95.28567 | 0.00% (0.02) | 7.261 | 7.274618 | 0.19% (0.06) | 83.514 | 83.53041 | 0.02% (0.12) |
| A simple model rocket / sim[4] "Simulation 5" | 319.75 | 319.8657 | 0.04% (0.10) | 95.278 | 95.28556 | 0.01% (0.02) | 7.806 | 7.822753 | 0.21% (0.10) | 84.386 | 84.4006 | 0.02% (0.14) |
| ARC payload rocket / sim[0] "Simulation 1" | 451.359 | 451.4078 | 0.01% (0.02) | 150.261 | 150.2482 | 0.01% (0.01) | 8.172 | 8.187026 | 0.18% (0.22) | 109.981 | 110.0218 | 0.04% (0.03) |
| Airstart timing / sim[0] "Simulation 1" | 1316.026 | 1315.953 | 0.01% (0.02) | 186.296 | 186.2944 | 0.00% (0.01) | 15.606 | 15.606 | 0.00% (0.00) | 94.532 | 93.43479 | 1.16% (1.25) |
| Airstart timing / sim[1] "Simulation 2" | 1289.023 | 1289.577 | 0.04% (0.05) | 190.063 | 190.0722 | 0.00% (0.01) | 16.004 | 16.004 | 0.00% (0.00) | 92.573 | 92.57969 | 0.01% (0.03) |
| Airstart timing / sim[2] "Simulation 3" | 1290.97 | 1291.941 | 0.08% (0.03) | 177.545 | 177.5546 | 0.01% (0.00) | 16.542 | 16.5415 | 0.00% (0.00) | 93.909 | 93.82604 | 0.09% (0.07) |
| Airstart timing / sim[3] "Simulation 4" | 1297.763 | 1297.777 | 0.00% (0.03) | 155.681 | 155.6936 | 0.01% (0.00) | 17.71 | 17.71 | 0.00% (0.00) | 94.091 | 94.05789 | 0.04% (0.09) |
| Airstart timing / sim[4] "Simulation 5" | 1265.477 | 1265.082 | 0.03% (0.08) | 136.5 | 136.5063 | 0.00% (0.00) | 18.86 | 18.86 | 0.00% (0.00) | 93.936 | 94.31078 | 0.40% (0.54) |
| Base drag hack (short-wide) / sim[0] "Simulation 1" | 98.068 | 98.19323 | 0.13% (0.03) | 47.097 | 47.12272 | 0.05% (0.02) | 4.595 | 4.596793 | 0.04% (0.10) | 27.159 | 27.2079 | 0.18% (0.06) |
| Base drag hack (short-wide) / sim[1] "Simulation 2" | 198.115 | 198.3623 | 0.12% (0.06) | 73.674 | 73.7055 | 0.04% (0.02) | 5.174 | 5.175331 | 0.03% (0.04) | 52.475 | 52.53429 | 0.11% (0.06) |
| Base drag hack (short-wide) / sim[2] "Simulation 3" | 314.512 | 314.9101 | 0.13% (0.06) | 91.39 | 91.41967 | 0.03% (0.02) | 6.915 | 6.918366 | 0.05% (0.05) | 81.015 | 81.11409 | 0.12% (0.06) |
| Chute release / sim[0] "Simulation 2" | 307.726 | 307.3465 | 0.12% (0.09) | 72.071 | 72.05921 | 0.02% (0.02) | 8.424 | 8.440487 | 0.20% (0.17) | 51.822 | 51.75588 | 0.13% (0.15) |
| Chute release / sim[1] "Simulation 3" | 487.936 | 487.9202 | 0.00% (0.08) | 106.285 | 106.2887 | 0.00% (0.02) | 9.962 | 9.949303 | 0.13% (0.12) | 64.897 | 65.3021 | 0.62% (0.64) |
| Clustered motors / sim[0] "Simulation 1" | 57.857 | 57.86821 | 0.02% (0.09) | 32.36 | 32.3681 | 0.03% (0.05) | 3.622 | 3.638846 | 0.47% (0.43) | 13.745 | 13.74356 | 0.01% (0.08) |
| Clustered motors / sim[1] "Simulation 2" | 142.209 | 142.2383 | 0.02% (0.05) | 57.628 | 57.63439 | 0.01% (0.03) | 5.316 | 5.314448 | 0.03% (0.02) | 29.569 | 29.5695 | 0.00% (0.04) |
| Clustered motors / sim[2] "Simulation 3 - too short delay" | 279.136 | 279.0643 | 0.03% (0.03) | 98.494 | 98.48045 | 0.01% (0.01) | 5.637 | 5.635191 | 0.03% (0.01) | 52.959 | 52.94085 | 0.03% (0.03) |
| Clustered motors / sim[3] "Simulation 4" | 306.964 | 306.7516 | 0.07% (0.04) | 98.493 | 98.46841 | 0.02% (0.01) | 7.277 | 7.270985 | 0.08% (0.03) | 59.255 | 59.21468 | 0.07% (0.04) |
| Clustered motors / sim[4] "Simulation 5" | 307.265 | 307.338 | 0.02% (0.07) | 98.465 | 98.47201 | 0.01% (0.02) | 7.41 | 7.437333 | 0.37% (0.18) | 58.813 | 58.82856 | 0.03% (0.06) |
| Deployable payload / sim[0] "Simulation 1" | 31.783 | 31.86173 | 0.25% (0.18) | 21.802 | 21.82735 | 0.12% (0.08) | 2.867 | 2.857083 | 0.35% (0.56) | 10.759 | 10.77745 | 0.17% (0.17) |
| Deployable payload / sim[1] "Simulation 2" | 95.512 | 95.5711 | 0.06% (0.17) | 40.945 | 40.95436 | 0.02% (0.06) | 4.729 | 4.724327 | 0.10% (0.21) | 29.163 | 29.17211 | 0.03% (0.12) |
| Deployable payload / sim[2] "Simulation 3 - too short delay" | 231.182 | 231.0703 | 0.05% (0.06) | 77.292 | 77.27218 | 0.03% (0.02) | 5.382 | 5.379874 | 0.04% (0.04) | 63.874 | 63.84377 | 0.05% (0.06) |
| Deployable payload / sim[3] "Simulation 4" | 262.499 | 262.4659 | 0.01% (0.07) | 77.285 | 77.28689 | 0.00% (0.01) | 7.182 | 7.182613 | 0.01% (0.05) | 73.53 | 73.52182 | 0.01% (0.07) |
| Deployable payload / sim[4] "Simulation 5" | 263.275 | 263.4174 | 0.05% (0.15) | 77.271 | 77.27449 | 0.00% (0.02) | 7.516 | 7.51289 | 0.04% (0.18) | 72.812 | 72.85148 | 0.05% (0.16) |
| Dual parachute deployment / sim[0] "Simulation 1" | 592.721 | 592.8101 | 0.02% (0.00) | 135.387 | 135.3946 | 0.01% (0.00) | 10.324 | 10.31575 | 0.08% (0.16) | 65.294 | 64.96291 | 0.51% (0.44) |
| Dual parachute deployment / sim[1] "Simulation 2" | 697.16 | 697.099 | 0.01% (0.03) | 140.914 | 140.9271 | 0.01% (0.02) | 11.446 | 11.45 | 0.03% (0.13) | 70.791 | 70.24699 | 0.77% (0.36) |
| Dual parachute deployment / sim[2] "Simulation 3" | 2223.846 | 2223.685 | 0.01% (0.01) | 388.569 | 388.5478 | 0.01% (0.00) | 17.352 | 17.39429 | 0.24% (0.04) | 129.906 | 130.0217 | 0.09% (0.09) |
| Dual parachute deployment / sim[3] "Simulation 4" | 897.473 | 897.4177 | 0.01% (0.00) | 190.816 | 190.8113 | 0.00% (0.00) | 12.194 | 12.20825 | 0.12% (0.10) | 78.265 | 78.92504 | 0.84% (0.49) |
| Dual parachute deployment / sim[4] "Simulation 5" | 1158.663 | 1158.575 | 0.01% (0.01) | 242.744 | 242.7401 | 0.00% (0.00) | 13.443 | 13.47229 | 0.22% (0.07) | 90.22 | 90.46745 | 0.27% (0.30) |
| Dual parachute deployment / sim[5] "Simulation 6" | 226.185 | 226.5005 | 0.14% (0.09) | 58.427 | 58.45967 | 0.06% (0.03) | 7.34 | 7.334833 | 0.07% (0.15) | 47.127 | 47.13528 | 0.02% (0.66) |
| Parallel booster staging / sim[0] "Simulation 1" | 1120.361 | 1120.734 | 0.03% (0.03) | 210.802 | 210.8084 | 0.00% (0.00) | 13.049 | 13.0485 | 0.00% (0.00) | 224.366 | 224.4314 | 0.03% (0.03) |
| Parallel booster staging / sim[1] "Simulation 2" | 848.398 | 848.5523 | 0.02% (0.03) | 188.761 | 188.7619 | 0.00% (0.00) | 11.149 | 11.15031 | 0.01% (0.10) | 163.367 | 163.3598 | 0.00% (0.01) |
| Pods--airframes and winglets / sim[0] "Simulation 1" | 31.928 | 31.83686 | 0.29% (0.19) | 24.753 | 24.72739 | 0.10% (0.07) | 2.807 | 2.787985 | 0.68% (0.47) | 10.323 | 10.27859 | 0.43% (0.23) |
| Pods--airframes and winglets / sim[1] "Simulation 2" | 89.669 | 89.61514 | 0.06% (0.15) | 45.58 | 45.57612 | 0.01% (0.07) | 4.346 | 4.331903 | 0.32% (0.30) | 24.876 | 24.86152 | 0.06% (0.08) |
| Pods--airframes and winglets / sim[2] "Simulation 3" | 197.536 | 197.2195 | 0.16% (0.15) | 71.885 | 71.88099 | 0.01% (0.04) | 6.213 | 6.200361 | 0.20% (0.26) | 51.05 | 50.95906 | 0.18% (0.16) |
| Pods--airframes and winglets / sim[3] "Simulation 4" | 206.121 | 206.057 | 0.03% (0.14) | 102.6 | 102.5904 | 0.01% (0.03) | 5.756 | 5.743316 | 0.22% (0.16) | 51.776 | 51.72892 | 0.09% (0.14) |
| Pods--airframes and winglets / sim[4] "Simulation 5" | 244.023 | 244.3638 | 0.14% (0.04) | 126.858 | 126.878 | 0.02% (0.02) | 5.976 | 5.965383 | 0.18% (0.14) | 60.771 | 60.8378 | 0.11% (0.03) |
| Pods--powered with recovery deployment / sim[0] "Powered Pods with Recovery Devices" | 342.565 | 342.2969 | 0.08% (0.08) | 92.443 | 92.40869 | 0.04% (0.02) | 8.087 | 8.080699 | 0.08% (0.09) | 82.058 | 81.95784 | 0.12% (0.06) |
| Pods--powered with recovery deployment / sim[1] "Unpowered Pods" | 289.62 | 289.3167 | 0.10% (0.17) | 84.674 | 84.64399 | 0.04% (0.16) | 7.885 | 7.887496 | 0.03% (0.18) | 69.932 | 69.89985 | 0.05% (0.09) |
| Pods--powered with recovery deployment / sim[2] "Sustainer Only [Turn Off Booster]" | 129.581 | 129.6903 | 0.08% (0.09) | 50.379 | 50.39828 | 0.04% (0.03) | 5.466 | 5.446385 | 0.36% (0.37) | 29.82 | 29.83723 | 0.06% (0.06) |
| Pods--powered with recovery deployment / sim[3] "BoosterOnly [Turn off Sustainer]" | 115.275 | 115.2176 | 0.05% (0.03) | 52.577 | 52.56578 | 0.02% (0.02) | 4.693 | 4.677731 | 0.33% (0.44) | 30.133 | 30.11664 | 0.05% (0.02) |
| Simulation extensions / sim[0] "No controlling" | 2462.535 | 2462.991 | 0.02% (0.06) | 240.707 | 240.7028 | 0.00% (0.00) | 22.461 | 22.46356 | 0.01% (0.05) | 169.453 | 169.8914 | 0.26% (0.26) |
| Simulation extensions / sim[1] "Active roll control" | 2461.954 | 2463.345 | 0.06% (0.04) | 240.707 | 240.7021 | 0.00% (0.00) | 22.436 | 22.44084 | 0.02% (0.05) | 170.07 | 170.1685 | 0.06% (0.03) |
| Simulation extensions / sim[2] "Roll control + air-start" | 2916.968 | 2917.561 | 0.02% (0.02) | 258.911 | 258.9146 | 0.00% (0.00) | 22.936 | 22.92887 | 0.03% (0.05) | 191.505 | 191.4818 | 0.01% (0.03) |
| Simulation scripting / sim[0] "No controlling" | 2465.451 | 2462.707 | 0.11% (0.03) | 240.709 | 240.7028 | 0.00% (0.00) | 22.448 | 22.44636 | 0.01% (0.04) | 169.59 | 169.6441 | 0.03% (0.18) |
| Simulation scripting / sim[1] "Active roll control" | 2460.83 | 2463.101 | 0.09% (0.04) | 240.692 | 240.7025 | 0.00% (0.00) | 22.43 | 22.43048 | 0.00% (0.05) | 169.524 | 169.9657 | 0.26% (0.20) |
| Simulation scripting / sim[2] "Roll control + air-start" | 2460.598 | 2461.445 | 0.03% (0.07) | 240.708 | 240.7071 | 0.00% (0.00) | 22.443 | 22.4213 | 0.10% (0.07) | 169.432 | 170.0109 | 0.34% (0.18) |
| Three stage low power rocket / sim[0] "Simulation 1" | 268.347 | 267.9613 | 0.14% (0.40) | 78.37 | 78.27684 | 0.12% (0.11) | 7.64 | 7.635721 | 0.06% (0.12) | 72.071 | 71.9723 | 0.14% (0.36) |
| Three stage low power rocket / sim[1] "Simulation 2" | 479.475 | 475.9809 | 0.73% (0.26) | 119.935 | 119.9037 | 0.03% (0.02) | 8.989 | 8.977595 | 0.13% (0.07) | 123.969 | 123.1391 | 0.67% (0.24) |
| Three stage low power rocket / sim[2] "Simulation 3" | 644.89 | 643.8628 | 0.16% (1.19) | 129.625 | 129.6856 | 0.05% (0.07) | 11.937 | 11.94207 | 0.04% (0.52) | 165.909 | 165.6536 | 0.15% (1.15) |
| Tube fin rocket / sim[0] "Simulation 1" | 282.234 | 282.2867 | 0.02% (0.02) | 119.326 | 119.3259 | 0.00% (0.02) | 5.933 | 5.928322 | 0.08% (0.22) | 75.614 | 75.58425 | 0.04% (0.05) |
| Two stage high power rocket / sim[0] "Simulation 1" | 674.979 | 675.0149 | 0.01% (0.04) | 158.799 | 158.7959 | 0.00% (0.05) | 11.091 | 11.0397 | 0.46% (0.21) | 64.194 | 64.57755 | 0.60% (0.19) |
| Two stage high power rocket / sim[1] "Simulation 2" | 1374.986 | 1375.239 | 0.02% (0.16) | 175.584 | 175.6312 | 0.03% (0.13) | 16.296 | 16.26176 | 0.21% (0.21) | 103.528 | 103.306 | 0.21% (0.31) |

B1 (XML attributes vs what the bridge reports as stored summary) and B4 (version-drift probes), aggregated:

| check | n | pass | fail | info | worst rel. err | tolerance | why |
|---|---|---|---|---|---|---|---|
| B1 loader fidelity \| maxAltitude | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| maxVelocity | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| maxAcceleration | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| maxMach | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| timeToApogee | 60 | 60 | 0 | 0 | 0.00164994 | abs 0.02 | OpenRocket core recomputes timeToApogee from the stored branch on load (same in the independent reference: A-layer proves engine==reference) |
| B1 loader fidelity \| flightTime | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| groundHitVelocity | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B1 loader fidelity \| launchRodVelocity | 60 | 60 | 0 | 0 | 0 | abs 0.0006 | XML stores 3 decimals |
| B3 engine vs oracle \| maxAltitude: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| maxVelocity: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| maxAcceleration: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| maxMach: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| timeToApogee: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| flightTime: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| groundHitVelocity: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B3 engine vs oracle \| launchRodVelocity: engine mean # vs reference mean # | 60 | 60 | 0 | 0 | - | exact |  |
| B4 version drift \| first IGNITION time : stored vs reference re-run | 60 | 60 | 0 | 0 | 0 | abs 0.05; abs 0.04; abs 0.2 | event times are quantized to the simulation time step; wind realization shifts them by < 1 step |
| B4 version drift \| first LIFTOFF time : stored vs reference re-run | 60 | 60 | 0 | 0 | 0.166667 | abs 0.05; abs 0.04; abs 0.2 | event times are quantized to the simulation time step; wind realization shifts them by < 1 step |
| B4 version drift \| first LAUNCHROD time : stored vs reference re-run | 60 | 60 | 0 | 0 | 0.0217391 | abs 0.05; abs 0.04; abs 0.2 | event times are quantized to the simulation time step; wind realization shifts them by < 1 step |
| B4 version drift \| first BURNOUT time : stored vs reference re-run | 60 | 60 | 0 | 0 | 5.53097e-5 | abs 0.05; abs 0.04; abs 0.2 | event times are quantized to the simulation time step; wind realization shifts them by < 1 step |
| B4 version drift \| launchRodVelocity: stored vs reference calm re-run | 60 | 60 | 0 | 0 | 3.19388e-4 | rel 0.005 or abs 0.0006 | wind dependent only through the first 0.1 s |
| B4 version drift \| event TYPE sequence of stored flight == engine re-run | 60 | 60 | 0 | 0 | - | exact | same flight scenario (staging, ejection, deployment order); TUMBLE may legitimately differ for marginally stable designs |

## 5. Layer C: analytical, determinism, round trip, editing

### C1–C5 analytical (programmatic rockets via doc.new/component.add/motors.assign; hand formulas written independently in the test)

Tolerances: CNα 1e-9 (identical closed form); CP 2e-3 (hand formula uses the exact MAC; OpenRocket integrates 48 chordwise strips, observed ≤ 3e-4); energy/mass identities 1e-9; sim-sampled thrust impulse 3 % (the simulator samples a piecewise-linear curve at its own time steps, observed ≤ 1e-8 here).

| group | case | check | expected | actual | rel. err | tolerance | status |
|---|---|---|---|---|---|---|---|
| C1 CNa | 4 fins, conical nose @Mach 0 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins, conical nose @Mach 0 | nose cone x_cp == 2L/3 (cone) | 0.1 | 0.1 | 0 | rel 1e-9 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0 | fin set CNa vs hand (Diederich/Barrowman) | 20.288 | 20.288 | 1.75114e-16 | rel 1e-9 | PASS |
| C1 CP | 4 fins, conical nose @Mach 0 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.491667 | 0.491578 | 1.80310e-4 | rel 0.0005 | PASS |
| C1 total | 4 fins, conical nose @Mach 0 | total CNa = 2 + CNa_fins | 22.288 | 22.288 | 1.59401e-16 | rel 1e-9 | PASS |
| C1 total | 4 fins, conical nose @Mach 0 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.456521 | 0.45644 | 1.76766e-4 | rel 0.0005 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0 | textbook closed form 4n(s/d)^2... K  (Mach->0) vs engine fin CNa | 20.288 | 20.288 | 1.75114e-16 | rel 1e-9 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0.3 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins, conical nose @Mach 0.3 | nose cone x_cp == 2L/3 (cone) | 0.1 | 0.1 | 0 | rel 1e-9 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0.3 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 4 fins, conical nose @Mach 0.3 | fin set CNa vs hand (Diederich/Barrowman) | 20.6008 | 20.6008 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins, conical nose @Mach 0.3 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.491667 | 0.491578 | 1.80310e-4 | rel 0.0005 | PASS |
| C1 total | 4 fins, conical nose @Mach 0.3 | total CNa = 2 + CNa_fins | 22.6008 | 22.6008 | 0 | rel 1e-9 | PASS |
| C1 total | 4 fins, conical nose @Mach 0.3 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.457007 | 0.456926 | 1.76819e-4 | rel 0.0005 | PASS |
| C1 total | 4 fins, conical nose @Mach 0.3 | default stability.compute uses Mach 0.3 (GUI convention) | 0.456926 | 0.456926 | 0 | 0 (bit-identical) | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 3 fins swept, conical nose @Mach 0 | nose cone x_cp == 2L/3 (cone) | 0.133333 | 0.133333 | 2.08167e-16 | rel 1e-9 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0 | fin set CNa vs hand (Diederich/Barrowman) | 22.327 | 22.327 | 4.77365e-16 | rel 1e-9 | PASS |
| C1 CP | 3 fins swept, conical nose @Mach 0 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.664394 | 0.664209 | 2.78998e-4 | rel 0.0005 | PASS |
| C1 total | 3 fins swept, conical nose @Mach 0 | total CNa = 2 + CNa_fins | 24.327 | 24.327 | 4.38119e-16 | rel 1e-9 | PASS |
| C1 total | 3 fins swept, conical nose @Mach 0 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.620734 | 0.620564 | 2.74071e-4 | rel 0.0005 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0 | textbook closed form 4n(s/d)^2... K  (Mach->0) vs engine fin CNa | 22.327 | 22.327 | 4.77365e-16 | rel 1e-9 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0.3 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 3 fins swept, conical nose @Mach 0.3 | nose cone x_cp == 2L/3 (cone) | 0.133333 | 0.133333 | 2.08167e-16 | rel 1e-9 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0.3 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 3 fins swept, conical nose @Mach 0.3 | fin set CNa vs hand (Diederich/Barrowman) | 22.7073 | 22.7073 | 4.69371e-16 | rel 1e-9 | PASS |
| C1 CP | 3 fins swept, conical nose @Mach 0.3 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.664394 | 0.664209 | 2.78998e-4 | rel 0.0005 | PASS |
| C1 total | 3 fins swept, conical nose @Mach 0.3 | total CNa = 2 + CNa_fins | 24.7073 | 24.7073 | 4.31377e-16 | rel 1e-9 | PASS |
| C1 total | 3 fins swept, conical nose @Mach 0.3 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.621406 | 0.621235 | 2.74152e-4 | rel 0.0005 | PASS |
| C1 total | 3 fins swept, conical nose @Mach 0.3 | default stability.compute uses Mach 0.3 (GUI convention) | 0.621235 | 0.621235 | 0 | 0 (bit-identical) | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins rectangular, conical nose @Mach 0 | nose cone x_cp == 2L/3 (cone) | 0.0666667 | 0.0666667 | 4.16334e-16 | rel 1e-9 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0 | fin set CNa vs hand (Diederich/Barrowman) | 9.68882 | 9.68882 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins rectangular, conical nose @Mach 0 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.355 | 0.355 | 1.56369e-16 | rel 0.0005 | PASS |
| C1 total | 4 fins rectangular, conical nose @Mach 0 | total CNa = 2 + CNa_fins | 11.6888 | 11.6888 | 0 | rel 1e-9 | PASS |
| C1 total | 4 fins rectangular, conical nose @Mach 0 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.305665 | 0.305665 | 1.81608e-16 | rel 0.0005 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0 | textbook closed form 4n(s/d)^2... K  (Mach->0) vs engine fin CNa | 9.68882 | 9.68882 | 0 | rel 1e-9 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0.3 | nose cone CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins rectangular, conical nose @Mach 0.3 | nose cone x_cp == 2L/3 (cone) | 0.0666667 | 0.0666667 | 4.16334e-16 | rel 1e-9 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0.3 | body tube CNa == 0 at AOA 0 | 0 | 0 | 0 | abs 1e-12 | PASS |
| C1 CNa | 4 fins rectangular, conical nose @Mach 0.3 | fin set CNa vs hand (Diederich/Barrowman) | 9.76313 | 9.76313 | 0 | rel 1e-9 | PASS |
| C1 CP | 4 fins rectangular, conical nose @Mach 0.3 | fin set x_cp vs hand (x_LE + MAC quarter-chord) | 0.355 | 0.355 | 1.56369e-16 | rel 0.0005 | PASS |
| C1 total | 4 fins rectangular, conical nose @Mach 0.3 | total CNa = 2 + CNa_fins | 11.7631 | 11.7631 | 0 | rel 1e-9 | PASS |
| C1 total | 4 fins rectangular, conical nose @Mach 0.3 | total CP = sum(CNa_i x_i)/sum(CNa_i) | 0.305977 | 0.305977 | 3.62846e-16 | rel 0.0005 | PASS |
| C1 total | 4 fins rectangular, conical nose @Mach 0.3 | default stability.compute uses Mach 0.3 (GUI convention) | 0.305977 | 0.305977 | 0 | 0 (bit-identical) | PASS |
| C1b | OGIVE | nose CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1b | OGIVE | nose x_cp vs (L A_b - V)/A_b from the profile | 0.0928584 | 0.0928611 | 2.94559e-5 | rel 0.002 | PASS |
| C1b | ELLIPSOID | nose CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1b | ELLIPSOID | nose x_cp vs (L A_b - V)/A_b from the profile | 0.0666667 | 0.0666764 | 1.45420e-4 | rel 0.002 | PASS |
| C1b | PARABOLIC | nose CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1b | PARABOLIC | nose x_cp vs (L A_b - V)/A_b from the profile | 0.0933333 | 0.093336 | 2.91172e-5 | rel 0.002 | PASS |
| C1b | HAACK | nose CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1b | HAACK | nose x_cp vs (L A_b - V)/A_b from the profile | 0.1 | 0.100003 | 2.75620e-5 | rel 0.002 | PASS |
| C1b | POWER | nose CNa == 2 | 2 | 2 | 0 | rel 1e-9 | PASS |
| C1b | POWER | nose x_cp vs (L A_b - V)/A_b from the profile | 0.1 | 0.100004 | 4.49740e-5 | rel 0.002 | PASS |
| C2 fins aft | offset -0.08 -> -0.04 m | calibers strictly increase |  | 0.6219 -> 1.1289 |  | exact | PASS |
| C2 fins aft | offset -0.04 -> 0 m | calibers strictly increase |  | 1.1289 -> 1.6358 |  | exact | PASS |
| C2 fins aft | offset 0 -> 0.04 m | calibers strictly increase |  | 1.6358 -> 2.1428 |  | exact | PASS |
| C2 fins aft | offset 0.04 -> 0.08 m | calibers strictly increase |  | 2.1428 -> 2.6498 |  | exact | PASS |
| C2 fins aft | offset -0.08 -> -0.04 m | CP moves aft (x grows aft) |  | 0.3813 -> 0.4178 |  | exact | PASS |
| C2 fins aft | offset -0.04 -> 0 m | CP moves aft (x grows aft) |  | 0.4178 -> 0.4542 |  | exact | PASS |
| C2 fins aft | offset 0 -> 0.04 m | CP moves aft (x grows aft) |  | 0.4542 -> 0.4907 |  | exact | PASS |
| C2 fins aft | offset 0.04 -> 0.08 m | CP moves aft (x grows aft) |  | 0.4907 -> 0.5271 |  | exact | PASS |
| C2 nose ballast | 0 -> 0.02 kg | calibers strictly INCREASE when mass is added to the nose (CG moves forward, away from CP) |  | 1.6358 -> 2.3338 |  | exact | PASS |
| C2 nose ballast | 0.02 -> 0.05 kg | calibers strictly INCREASE when mass is added to the nose (CG moves forward, away from CP) |  | 2.3338 -> 3.1493 |  | exact | PASS |
| C2 nose ballast | 0.05 -> 0.1 kg | calibers strictly INCREASE when mass is added to the nose (CG moves forward, away from CP) |  | 3.1493 -> 4.1149 |  | exact | PASS |
| C2 nose ballast | ballast 0.02 kg | launch mass increases by exactly the ballast | 0.196256 | 0.196256 | 0 | rel 1e-9 | PASS |
| C2 nose ballast | ballast 0.05 kg | launch mass increases by exactly the ballast | 0.226256 | 0.226256 | 1.22673e-16 | rel 1e-9 | PASS |
| C2 nose ballast | ballast 0.1 kg | launch mass increases by exactly the ballast | 0.276256 | 0.276256 | 2.00941e-16 | rel 1e-9 | PASS |
| C2 nose ballast | ballast 0.02 kg | CP unchanged by a point mass | 0.454216 | 0.454216 | 0 | rel 1e-9 | PASS |
| C2 nose ballast | ballast 0.05 kg | CP unchanged by a point mass | 0.454216 | 0.454216 | 0 | rel 1e-9 | PASS |
| C2 nose ballast | ballast 0.1 kg | CP unchanged by a point mass | 0.454216 | 0.454216 | 0 | rel 1e-9 | PASS |
| C2 tail ballast | 0 -> 0.05 kg | calibers strictly decrease when mass is added at the tail |  | 1.6358 -> 0.8996 |  | exact | PASS |
| C2 tail ballast | 0.05 -> 0.1 kg | calibers strictly decrease when mass is added at the tail |  | 0.8996 -> 0.4299 |  | exact | PASS |
| C2 CG identity | ballast 0.05 kg at nose | launchCgX == (M cg + m x)/(M+m) | 0.296752 | 0.296752 | 1.87062e-16 | rel 1e-9 | PASS |
| C3 static | A8 (Estes A8) | launchMass - burnoutMass == propellant mass of the motor | 0.00384 | 0.00384 | 3.16226e-15 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | A8 (Estes A8) | motor propellantMass == motor launch - burnout mass | 0.00384 | 0.00384 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | A8 (Estes A8) | sum(component masses) + motor launch mass == launch mass | 0.195355 | 0.195355 | 2.84156e-16 | rel 1e-9 | PASS |
| C3 flight | A8 (Estes A8) | series mass[0] == launch mass | 0.195355 | 0.195355 | 0 | rel 1e-9 | PASS |
| C3 flight | A8 (Estes A8) | series motor_mass[0] == motor launch mass | 0.01389 | 0.01389 | 0 | rel 1e-9 | PASS |
| C3 flight | A8 (Estes A8) | series mass[end] == burnout mass (no ejection of components) | 0.191515 | 0.191515 | 0 | rel 1e-9 | PASS |
| C3 flight | A8 (Estes A8) | mass lost in flight == propellant mass | 0.00384 | 0.00384 | 3.16226e-15 | rel 1e-9 or abs 1e-12 | PASS |
| C3 flight | A8 (Estes A8) | mass never increases |  |  |  | exact | PASS |
| C3 static | C6 (Estes C6) | launchMass - burnoutMass == propellant mass of the motor | 0.0108 | 0.0108 | 6.42490e-16 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | C6 (Estes C6) | motor propellantMass == motor launch - burnout mass | 0.0108 | 0.0108 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | C6 (Estes C6) | sum(component masses) + motor launch mass == launch mass | 0.204565 | 0.204565 | 1.35681e-16 | rel 1e-9 | PASS |
| C3 flight | C6 (Estes C6) | series mass[0] == launch mass | 0.204565 | 0.204565 | 0 | rel 1e-9 | PASS |
| C3 flight | C6 (Estes C6) | series motor_mass[0] == motor launch mass | 0.0231 | 0.0231 | 0 | rel 1e-9 | PASS |
| C3 flight | C6 (Estes C6) | series mass[end] == burnout mass (no ejection of components) | 0.193765 | 0.193765 | 0 | rel 1e-9 | PASS |
| C3 flight | C6 (Estes C6) | mass lost in flight == propellant mass | 0.0108 | 0.0108 | 6.42490e-16 | rel 1e-9 or abs 1e-12 | PASS |
| C3 flight | C6 (Estes C6) | mass never increases |  |  |  | exact | PASS |
| C3 static | F52 (AeroTech F52C) | launchMass - burnoutMass == propellant mass of the motor | 0.03 | 0.03 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | F52 (AeroTech F52C) | motor propellantMass == motor launch - burnout mass | 0.03 | 0.03 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | F52 (AeroTech F52C) | sum(component masses) + motor launch mass == launch mass | 0.265109 | 0.265109 | 0 | rel 1e-9 | PASS |
| C3 flight | F52 (AeroTech F52C) | series mass[0] == launch mass | 0.265109 | 0.265109 | 0 | rel 1e-9 | PASS |
| C3 flight | F52 (AeroTech F52C) | series motor_mass[0] == motor launch mass | 0.0814 | 0.0814 | 0 | rel 1e-9 | PASS |
| C3 flight | F52 (AeroTech F52C) | series mass[end] == burnout mass (no ejection of components) | 0.235109 | 0.235109 | 0 | rel 1e-9 | PASS |
| C3 flight | F52 (AeroTech F52C) | mass lost in flight == propellant mass | 0.03 | 0.03 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 flight | F52 (AeroTech F52C) | mass never increases |  |  |  | exact | PASS |
| C3 static | G77 (AeroTech G77R/L) | launchMass - burnoutMass == propellant mass of the motor | 0.0591 | 0.0591 | 4.69637e-16 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | G77 (AeroTech G77R/L) | motor propellantMass == motor launch - burnout mass | 0.0591 | 0.0591 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C3 static | G77 (AeroTech G77R/L) | sum(component masses) + motor launch mass == launch mass | 0.306106 | 0.306106 | 0 | rel 1e-9 | PASS |
| C3 flight | G77 (AeroTech G77R/L) | series mass[0] == launch mass | 0.306106 | 0.306106 | 0 | rel 1e-9 | PASS |
| C3 flight | G77 (AeroTech G77R/L) | series motor_mass[0] == motor launch mass | 0.122 | 0.122 | 0 | rel 1e-9 | PASS |
| C3 flight | G77 (AeroTech G77R/L) | series mass[end] == burnout mass (no ejection of components) | 0.247006 | 0.247006 | 0 | rel 1e-9 | PASS |
| C3 flight | G77 (AeroTech G77R/L) | mass lost in flight == propellant mass | 0.0591 | 0.0591 | 4.69637e-16 | rel 1e-9 or abs 1e-12 | PASS |
| C3 flight | G77 (AeroTech G77R/L) | mass never increases |  |  |  | exact | PASS |
| C4a | C6 CD=0 | coast window exists |  | i0=88 i1=139 burnout=1.86 apogee=4.552624999999992 |  | exact | PASS |
| C4a | C6 CD=0 | at least 40% of coast samples have \|AOA\| < 1e-3 rad (vacuum-clean) |  | 45/51 |  | exact | PASS |
| C4a | C6 CD=0 | coast (\|AOA\|<1e-3): vertical acceleration == -g(h)  (max rel dev) | 0 | 4.60137e-7 | 1 | abs 0.002 | PASS |
| C4a | C6 CD=0 | drag force during coast == 0 N (max) | 0 | 0 | 0 | abs 1e-9 | PASS |
| C4a | C6 CD=0 | coast: specific mechanical energy drift / initial KE | 0 | 1.06015e-7 | 1 | abs 0.003 | PASS |
| C4a | C6 CD=0 | apogee == h_bo + v_bo^2/(2 g_mean) | 62.9079 | 62.9079 | 3.98563e-7 | rel 0.003 | PASS |
| C4a | C6 CD=0 | time burnout->apogee == v_bo/g | 2.5477 | 2.55 | 9.01372e-4 | rel 0.005 | PASS |
| C4a | F52 CD=0 | coast window exists |  | i0=83 i1=1325 burnout=1.329 apogee=27.141059260817816 |  | exact | PASS |
| C4a | F52 CD=0 | at least 40% of coast samples have \|AOA\| < 1e-3 rad (vacuum-clean) |  | 811/1242 |  | exact | PASS |
| C4a | F52 CD=0 | coast (\|AOA\|<1e-3): vertical acceleration == -g(h)  (max rel dev) | 0 | 8.37273e-4 | 1 | abs 0.002 | PASS |
| C4a | F52 CD=0 | drag force during coast == 0 N (max) | 0 | 0 | 0 | abs 1e-9 | PASS |
| C4a | F52 CD=0 | coast: specific mechanical energy drift / initial KE | 0 | 0.00108873 | 1 | abs 0.003 | PASS |
| C4a | F52 CD=0 | apogee == h_bo + v_bo^2/(2 g_mean) | 3439.08 | 3435.56 | 0.00102401 | rel 0.003 | PASS |
| C4a | F52 CD=0 | time burnout->apogee == v_bo/g | 25.7053 | 25.7088 | 1.39301e-4 | rel 0.005 | PASS |
| C4b | C6 real drag | apogee < h_bo + v_bo^2/(2 g)  (vacuum free-fall upper bound) |  | apogee=51.722 bound=54.571 |  | exact | PASS |
| C4b | C6 real drag | drag actually matters (apogee < 99.9% of bound) |  |  |  | exact | PASS |
| C4b | C6 real drag | coast: max energy RISE between samples / KE (must be ~0) | 0 | 0 | 0 | abs 0.0005 | PASS |
| C4b | C6 real drag | altitude == trapz(vertical velocity) up to apogee: max abs err [m] relative to apogee | 0 | 9.22036e-6 | 1 | abs 0.005 | PASS |
| C4b | C6 real drag | vertical velocity == trapz(vertical acceleration) up to apogee: max abs err relative to max velocity | 0 | 1.46925e-4 | 1 | abs 0.02 | PASS |
| C4b | C6 real drag | altitude == trapz(vertical velocity) over the WHOLE flight: max abs err relative to apogee | 0 | 0.0017056 | 1 | abs 0.01 | PASS |
| C4b | C6 real drag | apogee event time matches argmax(altitude) |  | argmax t=4.1026249999999935 event=4.1026249999999935 |  | exact | PASS |
| C4b | C6 real drag | vertical velocity changes sign exactly at apogee |  |  |  | exact | PASS |
| C4b | F52 real drag | apogee < h_bo + v_bo^2/(2 g)  (vacuum free-fall upper bound) |  | apogee=436.036 bound=1291.326 |  | exact | PASS |
| C4b | F52 real drag | drag actually matters (apogee < 99.9% of bound) |  |  |  | exact | PASS |
| C4b | F52 real drag | coast: max energy RISE between samples / KE (must be ~0) | 0 | 0 | 0 | abs 0.0005 | PASS |
| C4b | F52 real drag | altitude == trapz(vertical velocity) up to apogee: max abs err [m] relative to apogee | 0 | 5.14109e-5 | 1 | abs 0.005 | PASS |
| C4b | F52 real drag | vertical velocity == trapz(vertical acceleration) up to apogee: max abs err relative to max velocity | 0 | 2.01288e-4 | 1 | abs 0.02 | PASS |
| C4b | F52 real drag | altitude == trapz(vertical velocity) over the WHOLE flight: max abs err relative to apogee | 0 | 8.11323e-4 | 1 | abs 0.01 | PASS |
| C4b | F52 real drag | apogee event time matches argmax(altitude) |  | argmax t=7.5604657857773665 event=7.610465785777366 |  | exact | PASS |
| C4b | F52 real drag | vertical velocity changes sign exactly at apogee |  |  |  | exact | PASS |
| C4b | A8 real drag | apogee < h_bo + v_bo^2/(2 g)  (vacuum free-fall upper bound) |  | apogee=3.798 bound=3.812 |  | exact | PASS |
| C4b | A8 real drag | drag actually matters (apogee < 99.9% of bound) |  |  |  | exact | PASS |
| C4b | A8 real drag | coast: max energy RISE between samples / KE (must be ~0) | 0 | 0 | 0 | abs 0.0005 | PASS |
| C4b | A8 real drag | altitude == trapz(vertical velocity) up to apogee: max abs err [m] relative to apogee | 0 | 9.37870e-5 | 1 | abs 0.005 | PASS |
| C4b | A8 real drag | vertical velocity == trapz(vertical acceleration) up to apogee: max abs err relative to max velocity | 0 | 8.67859e-4 | 1 | abs 0.02 | PASS |
| C4b | A8 real drag | altitude == trapz(vertical velocity) over the WHOLE flight: max abs err relative to apogee | 0 | 0.00892127 | 1 | abs 0.01 | PASS |
| C4b | A8 real drag | apogee event time matches argmax(altitude) |  | argmax t=1.2051445312500004 event=1.2551445312500005 |  | exact | PASS |
| C4b | A8 real drag | vertical velocity changes sign exactly at apogee |  |  |  | exact | PASS |
| C5 | Estes A8 (query A8) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 2.1504 | 2.1504 | 0 | rel 1e-9 | PASS |
| C5 | Estes A8 (query A8) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 0.5266917591252613 vs last point 0.534 |  | exact | PASS |
| C5 | Estes A8 (query A8) | average thrust == impulse/burn-time estimate | 4.07953 | 4.08284 | 8.11829e-4 | rel 0.005 | PASS |
| C5 | Estes A8 (query A8) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | Estes A8 (query A8) | max thrust == max of curve | 9.555 | 9.555 | 0 | rel 1e-12 | PASS |
| C5 | Estes A8 (query A8) | total impulse 2.150 N*s within NAR class A band [1.26, 2.5] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | Estes A8 (query A8) | average thrust vs designation number 8 N |  | 4.07953 |  | 0 (bit-identical) | info |
| C5 | Estes A8 (query A8) | propellant mass == launch - burnout | 0.00384 | 0.00384 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | Estes A8 (query A8) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (Estes A8) | 2.1504 | 2.1504 | 0 | rel 0.03 | PASS |
| C5 | Estes C6 (query C6) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 8.81724 | 8.81724 | 0 | rel 1e-9 | PASS |
| C5 | Estes C6 (query C6) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 1.8300017723084288 vs last point 1.86 |  | exact | PASS |
| C5 | Estes C6 (query C6) | average thrust == impulse/burn-time estimate | 4.81238 | 4.81816 | 0.00119843 | rel 0.005 | PASS |
| C5 | Estes C6 (query C6) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | Estes C6 (query C6) | max thrust == max of curve | 14.09 | 14.09 | 0 | rel 1e-12 | PASS |
| C5 | Estes C6 (query C6) | total impulse 8.817 N*s within NAR class C band [5.01, 10] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | Estes C6 (query C6) | average thrust vs designation number 6 N | 6 | 4.81238 | 0.197936 | rel 0.2 | PASS |
| C5 | Estes C6 (query C6) | propellant mass == launch - burnout | 0.0108 | 0.0108 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | Estes C6 (query C6) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (Estes C6) | 8.81724 | 8.81724 | 1.13609e-8 | rel 0.03 | PASS |
| C5 | Estes D12 (query D12) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 16.8391 | 16.8391 | 0 | rel 1e-9 | PASS |
| C5 | Estes D12 (query D12) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 1.6094019622899622 vs last point 1.65 |  | exact | PASS |
| C5 | Estes D12 (query D12) | average thrust == impulse/burn-time estimate | 10.4442 | 10.463 | 0.00179193 | rel 0.005 | PASS |
| C5 | Estes D12 (query D12) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | Estes D12 (query D12) | max thrust == max of curve | 29.73 | 29.73 | 0 | rel 1e-12 | PASS |
| C5 | Estes D12 (query D12) | total impulse 16.839 N*s within NAR class D band [10.01, 20] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | Estes D12 (query D12) | average thrust vs designation number 12 N | 12 | 10.4442 | 0.129647 | rel 0.2 | PASS |
| C5 | Estes D12 (query D12) | propellant mass == launch - burnout | 0.0211 | 0.0211 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | Estes D12 (query D12) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (Estes D12) | 16.8391 | 16.8391 | 6.99358e-7 | rel 0.03 | PASS |
| C5 | Estes E9 (query E9) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 27.8669 | 27.8669 | 0 | rel 1e-9 | PASS |
| C5 | Estes E9 (query E9) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 3.0420147874306838 vs last point 3.09 |  | exact | PASS |
| C5 | Estes E9 (query E9) | average thrust == impulse/burn-time estimate | 9.15299 | 9.16067 | 8.38156e-4 | rel 0.005 | PASS |
| C5 | Estes E9 (query E9) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | Estes E9 (query E9) | max thrust == max of curve | 19.47 | 19.47 | 0 | rel 1e-12 | PASS |
| C5 | Estes E9 (query E9) | total impulse 27.867 N*s within NAR class E band [20.01, 40] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | Estes E9 (query E9) | average thrust vs designation number 9 N | 9 | 9.15299 | 0.0167148 | rel 0.2 | PASS |
| C5 | Estes E9 (query E9) | propellant mass == launch - burnout | 0.0358 | 0.0358 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | Estes E9 (query E9) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (Estes E9) | 27.8669 | 27.8669 | 2.11550e-8 | rel 0.03 | PASS |
| C5 | AeroTech F52C (query F52) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 66.3108 | 66.3108 | 0 | rel 1e-9 | PASS |
| C5 | AeroTech F52C (query F52) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 1.2547473974339476 vs last point 1.329 |  | exact | PASS |
| C5 | AeroTech F52C (query F52) | average thrust == impulse/burn-time estimate | 52.7984 | 52.8479 | 9.37177e-4 | rel 0.005 | PASS |
| C5 | AeroTech F52C (query F52) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | AeroTech F52C (query F52) | max thrust == max of curve | 61.323 | 61.323 | 0 | rel 1e-12 | PASS |
| C5 | AeroTech F52C (query F52) | total impulse 66.311 N*s within NAR class F band [40.01, 80] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | AeroTech F52C (query F52) | average thrust vs designation number 52 N | 52 | 52.7984 | 0.0151218 | rel 0.2 | PASS |
| C5 | AeroTech F52C (query F52) | propellant mass == launch - burnout | 0.03 | 0.03 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | AeroTech F52C (query F52) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (AeroTech F52C) | 66.3108 | 66.3108 | 6.42920e-16 | rel 0.03 | PASS |
| C5 | AeroTech G77R/L (query G77) | trapz(thrust curve from motors.get) == OpenRocket total impulse estimate | 101.697 | 101.697 | 0 | rel 1e-9 | PASS |
| C5 | AeroTech G77R/L (query G77) | burn-time estimate <= last curve point (OpenRocket cuts the tail below a thrust threshold) |  | estimate 1.2618555803976288 vs last point 1.277 |  | exact | PASS |
| C5 | AeroTech G77R/L (query G77) | average thrust == impulse/burn-time estimate | 80.5636 | 80.5934 | 3.69720e-4 | rel 0.005 | PASS |
| C5 | AeroTech G77R/L (query G77) | thrust curve starts at t>=0, non-decreasing time, thrust>=0 |  |  |  | exact | PASS |
| C5 | AeroTech G77R/L (query G77) | max thrust == max of curve | 99.309 | 99.309 | 0 | rel 1e-12 | PASS |
| C5 | AeroTech G77R/L (query G77) | total impulse 101.697 N*s within NAR class G band [80.01, 160] (+-2%) |  | class bands are definitional (each letter doubles) |  | exact | PASS |
| C5 | AeroTech G77R/L (query G77) | average thrust vs designation number 77 N | 77 | 80.5636 | 0.0442328 | rel 0.2 | PASS |
| C5 | AeroTech G77R/L (query G77) | propellant mass == launch - burnout | 0.0591 | 0.0591 | 0 | rel 1e-9 or abs 1e-12 | PASS |
| C5 flight | AeroTech G77R/L (query G77) | trapz(sim thrust series, dt=0.01) vs impulse of the assigned motor (AeroTech G77R/L) | 101.697 | 101.697 | 1.39737e-16 | rel 0.03 | PASS |

### C6/C7 determinism, seeds, save→open round trip

| check | n | pass | fail | info | worst rel. err | tolerance | why |
|---|---|---|---|---|---|---|---|
| C6 seeds \| seed # vs seed # give different series | 1 | 1 | 0 | 0 | - | exact |  |
| C6 seeds \| but the difference is physically small | 1 | 1 | 0 | 0 | 8.59487e-11 | rel 0.005 |  |
| C6 wind \| wind # m/s drifts the rocket more than zero wind | 1 | 1 | 0 | 0 | - | exact |  |
| C6 wind \| at least # distinct apogees across # loads | 1 | 1 | 0 | 0 | - | exact |  |
| C7 \| simulation count preserved | 7 | 7 | 0 | 0 | - | exact |  |
| C7 \| name/configId preserved | 23 | 23 | 0 | 0 | - | exact |  |
| C7 stored \| maxAltitude after save/open vs run | 23 | 23 | 0 | 0 | 5.76377e-6 | rel 0.002 or abs 0.001 | file stores 3-4 significant decimals |
| C7 stored \| maxVelocity after save/open vs run | 23 | 23 | 0 | 0 | 1.04850e-5 | rel 0.002 or abs 0.001 | file stores 3-4 significant decimals |
| C7 stored \| flightTime after save/open vs run | 23 | 23 | 0 | 0 | 2.68393e-5 | rel 0.002 or abs 0.001 | file stores 3-4 significant decimals |
| C7 \| flight configuration ids + motors preserved | 7 | 7 | 0 | 0 | - | exact |  |
| C7 static \| cpX | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| cnAlpha | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| launchCgX | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| burnoutCgX | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| launchMass | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| burnoutMass | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 static \| marginCalibers | 21 | 21 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| C7 re-sim \| summary after save/open re-run vs original run | 23 | 23 | 0 | 0 | 0 | abs 1e-9 | identical inputs; only text round-trip of doubles in the .ork file |
| C7 re-sim \| branch count | 23 | 23 | 0 | 0 | - | exact |  |
| C7 re-sim \| event type sequence | 23 | 23 | 0 | 0 | - | exact |  |
| C7 re-sim \| altitude series max abs diff | 23 | 23 | 0 | 0 | 0 | abs 0.000001 |  |
| C7 tree \| tree/properties identical after save+open | 7 | 7 | 0 | 0 | - | exact |  |
| C7b \| simulation survives save/open | 1 | 1 | 0 | 0 | - | exact |  |
| C7b \| stability cpX | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| C7b \| stability launchCgX | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| C7b \| stability launchMass | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| C7b \| stability burnoutMass | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| C7b \| stability marginCalibers | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| C7b \| simulation results identical after second round trip | 1 | 1 | 0 | 0 | - | exact |  |
| C7b \| tree after #st round trip == tree as built | 1 | 1 | 0 | 0 | - | exact |  |
| C7b \| tree after #nd round trip == after #st | 1 | 1 | 0 | 0 | - | exact |  |

| group | case | check | expected | actual | rel. err | tolerance | status | note |
|---|---|---|---|---|---|---|---|---|
| C6 determinism | A simple model rocket.ork sim3 calm seed 4242 | two fresh loads give bit-identical summary/events/series |  | apogee 319.1361277139213 vs 319.1361277139213 |  | exact | PASS |  |
| C6 determinism | A simple model rocket.ork sim3 calm seed 4242 | 3 reruns in the same doc == fresh run |  |  |  | exact | PASS |  |
| C6 determinism | Two stage high power rocket.ork sim0 calm seed 4242 | two fresh loads give bit-identical summary/events/series |  | apogee 678.1454807726207 vs 678.1454807726207 |  | exact | PASS |  |
| C6 determinism | Two stage high power rocket.ork sim0 calm seed 4242 | 3 reruns in the same doc == fresh run |  |  |  | exact | PASS |  |
| C6 determinism | turbulent, same doc | rerun vs single run (different docs) apogee |  | 317.31236081097495 vs 317.31236081097495 |  | 0 (bit-identical) | info |  |
| C6 determinism | A simple model rocket sim3 TURBULENT seed 4242 | two fresh loads with the same randomSeed give identical results |  | apogee 317.31236081097495 vs 317.31236081097495; time 83.70186631070128 vs 83.70186631070128 |  | exact | PASS | BUG #4 (docs/PROTOCOL.md promises reproducibility): the pink-noise wind seed is a final field fixed when SimulationOptions is constructed (random at every load) and is NOT driven by randomSeed; randomSeed only seeds the pitch/yaw jitter in RK4SimulationStepper. |
| C6 determinism | A simple model rocket sim3 turbulence=0 seed 4242 | removing turbulence makes it reproducible (=> turbulence seed is the only unseeded randomness) |  |  |  | exact | PASS |  |

### C8/C9 editing isolation, read-every-property, set-to-own-value, read-only invariance

| group | checks | pass | fail | info |
|---|---|---|---|---|
| R1 read-only | 1 | 1 | 0 | 0 |
| R2 sim invariance | 32 | 32 | 0 | 0 |
| R3 new design | 1 | 1 | 0 | 0 |
| R4 file integrity | 3 | 3 | 0 | 0 |
| C9 read | 2 | 1 | 0 | 1 |
| C9b no-op | 377 | 376 | 0 | 1 |
| C8 isolation | 7 | 4 | 0 | 3 |
| C8 coupling (same component) | 134 | 0 | 0 | 134 |
| C8b | 6 | 6 | 0 | 0 |
| C8c atomicity | 4 | 4 | 0 | 0 |

| group | case | check | status | detail |
|---|---|---|---|---|
| R1 read-only | A simple model rocket | rocket.get ; rocket.get -> identical property values | PASS |  |
| R2 sim invariance | 3D printable nose cone and fins.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | 3D printable nose cone and fins.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | A simple model rocket.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | A simple model rocket.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | ARC payload rocket.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Airstart timing.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Airstart timing.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Base drag hack (short-wide).ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Base drag hack (short-wide).ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Chute release.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Chute release.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Clustered motors.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Clustered motors.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Deployable payload.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Deployable payload.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Dual parachute deployment.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Dual parachute deployment.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Parallel booster staging.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Parallel booster staging.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Pods--airframes and winglets.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Pods--airframes and winglets.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Pods--powered with recovery deployment.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Pods--powered with recovery deployment.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Simulation extensions.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Simulation extensions.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Simulation scripting.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Simulation scripting.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Three stage low power rocket.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Three stage low power rocket.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Tube fin rocket.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Two stage high power rocket.ork sim0 | results identical with/without a preceding rocket.get | PASS |  |
| R2 sim invariance | Two stage high power rocket.ork sim1 | results identical with/without a preceding rocket.get | PASS |  |
| R3 new design | doc.new + nose + tube | summary.launchMass > 0 after a few rocket.get calls (as the UI does) | PASS | launchMass=0.10906262152334266 structureMass=0.10906262152334266 stageNumber/stageActive=["stageActive=true","stageNumber=0"] |
| R4 file integrity | Two stage high power rocket.ork | saved XML (ids/flightdata stripped) identical with and without a preceding rocket.get | PASS | <stage number> lines differ: <stage number="0",<stage number="1",<stage number="0",<stage number="1" vs <stage number="0",<stage number="1",<stage number="0",<stage number="1"; separationconfiguration blocks 2 vs 2 |
| R4 file integrity | Three stage low power rocket.ork | saved XML (ids/flightdata stripped) identical with and without a preceding rocket.get | PASS | <stage number> lines differ: <stage number="0",<stage number="1",<stage number="2",<stage number="0",<stage number="1",<stage number="2",<stage number="0",<stage number="1",<stage number="2" vs <stage number="0",<stage number="1",<stage number="2",<stage numbe |
| R4 file integrity | A simple model rocket.ork | saved XML (ids/flightdata stripped) identical with and without a preceding rocket.get | PASS | <stage number> lines differ: <stage number="0",<stage number="0",<stage number="0",<stage number="0",<stage number="0" vs <stage number="0",<stage number="0",<stage number="0",<stage number="0",<stage number="0"; separationconfiguration blocks 0 vs 0 |
| C9 read | all examples | components read / property values read | info | 376 components, 20768 properties ({"boolean":5842,"number":9402,"enum":2306,"string":1716,"int":1502}) |
| C9 read | all examples | every property of every component readable and well-formed | PASS |  |
| C8 isolation | kitchen sink (17 components) | trials | info | 515 single-property edits accepted, 17 rejected by OpenRocket (invalid values), 71 read back different from the request (clamped/normalised) |
| C8 isolation | kitchen sink | no settable property of ANOTHER component (unless its automatic flag is on) changes when one property is edited | PASS |  |
| C8 isolation | kitchen sink | same-component coupling limited to documented dependents (auto flags, positioning triple, override flags, coupled geometry) | PASS |  |
| C8 isolation | kitchen sink | requested value not read back / revert residue | info | SELF-revert of NoseCone.axialMethod left residue: Nose Cone.axialOffset 0->-0.75 \| NoseCone.axialOffset: asked 0.002 got 0 \| SELF-revert of NoseCone.axialOffset left residue: Nose Cone.axialOffset -0.75->0 \| NoseCone.clipped: asked true got false \| SELF-revert |
| C8 isolation | kitchen sink | every reverted edit leaves the design exactly as before (no residue) | PASS |  |
| C8 isolation | kitchen sink | same-component revert residue (re-writing one field does not restore its coupled dependents) | info | 43 cases |
| C8 isolation | kitchen sink | a meaningful number of edits was exercised (>= 150) | PASS | 515 |
| C8b | remove MassComponent | only the removed component disappears; other components keep all property values | PASS | Rocket.sectionMass, Sustainer.sectionMass, Body Tube.sectionMass |
| C8b | remove MassComponent | removed component no longer in tree | PASS |  |
| C8b | add MassComponent | adding a component leaves all others unchanged | PASS |  |
| C8b | move Parachute | new parent | PASS | 1b6d8c36-9a13-4514-83f9-340a20787884 |
| C8b | move Parachute | other components unchanged by the move | PASS |  |
| C8b | invalid add | NoseCone inside BodyTube is rejected with -32004 | PASS |  |
| C8c atomicity | component.add with an unknown property | is rejected | PASS | -32602 Unknown property 'noSuchProperty' on MassComponent. Valid: [aerodynamic, after, angleOffset, autoRadius, axialFront, axialMethod, axialOffset, axisymmetric, bypassComponentChangeEvent, cDOverridden, cGOverridden, comment, componentMass, debugName, densi |
| C8c atomicity | component.add with an unknown property | no half-created component remains in the design | PASS | components before 19, after 19 |
| C8c atomicity | component.setProperties {length ok, bogus} | rejected request changes nothing (all-or-nothing) | PASS |  |
| C8c atomicity | negative length | never yields a negative or NaN length in the design | PASS | length now 0 (accepted) |

Same-component coupling observed when ONE property is written (all are OpenRocket setter semantics; no write ever changed a settable property of ANOTHER component except automatic ones):

| edited property | also changes |
|---|---|
| BodyTube.axialMethod | axialOffset |
| BodyTube.cDOverridden | overrideCD |
| BodyTube.cGOverridden | overrideCGX |
| BodyTube.filled | innerRadius, thickness |
| BodyTube.innerRadius | thickness |
| BodyTube.massOverridden | overrideMass |
| BodyTube.outerRadius | innerRadius |
| BodyTube.thickness | innerRadius |
| Bulkhead.axialMethod | axialOffset |
| Bulkhead.cDOverridden | overrideCD |
| Bulkhead.cGOverridden | overrideCGX |
| Bulkhead.massOverridden | overrideMass |
| Bulkhead.outerRadius | thickness |
| Bulkhead.outerRadiusAutomatic | outerRadius, thickness |
| CenteringRing.axialMethod | axialOffset |
| CenteringRing.cDOverridden | overrideCD |
| CenteringRing.cGOverridden | overrideCGX |
| CenteringRing.innerRadius | innerRadiusAutomatic, thickness |
| CenteringRing.massOverridden | overrideMass |
| CenteringRing.outerRadius | thickness |
| CenteringRing.outerRadiusAutomatic | outerRadius, thickness |
| CenteringRing.thickness | innerRadius, innerRadiusAutomatic |
| EllipticalFinSet.angleOffset | baseRotation |
| EllipticalFinSet.axialMethod | axialOffset |
| EllipticalFinSet.baseRotation | angleOffset |
| EllipticalFinSet.cDOverridden | overrideCD |
| EllipticalFinSet.cGOverridden | overrideCGX |
| EllipticalFinSet.length | tabOffset |
| EllipticalFinSet.massOverridden | overrideMass |
| EllipticalFinSet.tabLength | tabOffset |
| EllipticalFinSet.tabOffsetMethod | tabOffset |
| EngineBlock.axialMethod | axialOffset |
| EngineBlock.cDOverridden | overrideCD |
| EngineBlock.cGOverridden | overrideCGX |
| EngineBlock.innerRadius | thickness |
| EngineBlock.massOverridden | overrideMass |
| EngineBlock.outerRadius | innerRadius |
| EngineBlock.outerRadiusAutomatic | innerRadius, outerRadius |
| EngineBlock.thickness | innerRadius |
| InnerTube.axialMethod | axialOffset |
| InnerTube.cDOverridden | overrideCD |
| InnerTube.cGOverridden | overrideCGX |
| InnerTube.clusterScale | clusterScaleAbsolute |
| InnerTube.clusterScaleAbsolute | clusterScale |
| InnerTube.innerRadius | thickness |
| InnerTube.massOverridden | overrideMass |
| InnerTube.outerRadius | innerRadius |
| InnerTube.thickness | innerRadius |
| LaunchLug.axialMethod | axialOffset |
| LaunchLug.cDOverridden | overrideCD |
| LaunchLug.cGOverridden | overrideCGX |
| LaunchLug.innerRadius | outerRadius |
| LaunchLug.massOverridden | overrideMass |
| LaunchLug.outerRadius | innerRadius |
| LaunchLug.thickness | innerRadius |
| MassComponent.axialMethod | axialOffset |
| MassComponent.cDOverridden | overrideCD |
| MassComponent.cGOverridden | overrideCGX |
| MassComponent.componentMass | density |
| MassComponent.density | componentMass |
| MassComponent.length | density |
| MassComponent.massOverridden | overrideMass |
| MassComponent.radius | density |
| MassComponent.radiusAutomatic | length, radius |
| NoseCone.aftRadius | baseRadius |
| NoseCone.aftRadiusAutomatic | baseRadiusAutomatic |
| NoseCone.aftShoulderCapped | shoulderCapped |
| NoseCone.aftShoulderLength | shoulderLength |
| NoseCone.aftShoulderRadius | shoulderRadius |
| NoseCone.aftShoulderThickness | shoulderThickness |
| NoseCone.baseRadius | aftRadius |
| NoseCone.baseRadiusAutomatic | aftRadiusAutomatic |
| NoseCone.cDOverridden | overrideCD |
| NoseCone.cGOverridden | overrideCGX |
| NoseCone.filled | thickness |
| NoseCone.flipped | aftRadius, foreRadius |
| NoseCone.foreRadiusAutomatic | foreRadius |
| NoseCone.massOverridden | overrideMass |
| NoseCone.shapeType | shapeParameter |
| NoseCone.shoulderCapped | aftShoulderCapped |
| NoseCone.shoulderLength | aftShoulderLength |
| NoseCone.shoulderRadius | aftShoulderRadius |
| NoseCone.shoulderThickness | aftShoulderThickness |
| Parachute.area | diameter |
| Parachute.axialMethod | axialOffset |
| Parachute.cD | cDAutomatic |
| Parachute.cDOverridden | overrideCD |
| Parachute.cGOverridden | overrideCGX |
| Parachute.diameter | area |
| Parachute.massOverridden | overrideMass |
| Parachute.radiusAutomatic | length, radius |
| RailButton.axialMethod | axialOffset |
| RailButton.cDOverridden | overrideCD |
| RailButton.cGOverridden | overrideCGX |
| RailButton.massOverridden | overrideMass |
| ShockCord.axialMethod | axialOffset |
| ShockCord.cDOverridden | overrideCD |
| ShockCord.cGOverridden | overrideCGX |
| ShockCord.massOverridden | overrideMass |
| ShockCord.radiusAutomatic | length, radius |
| Streamer.area | cD, stripLength, stripWidth |
| Streamer.aspectRatio | cD, stripLength, stripWidth |
| Streamer.axialMethod | axialOffset |
| Streamer.cD | cDAutomatic |
| Streamer.cDOverridden | overrideCD |
| Streamer.cGOverridden | overrideCGX |
| Streamer.massOverridden | overrideMass |
| Streamer.material | cD |
| Streamer.radiusAutomatic | length, radius |
| Streamer.stripLength | area, aspectRatio, cD |
| Streamer.stripWidth | area, aspectRatio |
| Transition.axialMethod | axialOffset |
| Transition.cDOverridden | overrideCD |
| Transition.cGOverridden | overrideCGX |
| Transition.filled | thickness |
| Transition.massOverridden | overrideMass |
| Transition.shapeType | shapeParameter |
| TrapezoidFinSet.angleOffset | baseRotation |
| TrapezoidFinSet.axialMethod | axialOffset |
| TrapezoidFinSet.baseRotation | angleOffset |
| TrapezoidFinSet.cDOverridden | overrideCD |
| TrapezoidFinSet.cGOverridden | overrideCGX |
| TrapezoidFinSet.height | sweepAngle |
| TrapezoidFinSet.massOverridden | overrideMass |
| TrapezoidFinSet.sweep | sweepAngle |
| TrapezoidFinSet.sweepAngle | sweep |
| TrapezoidFinSet.tabOffsetMethod | tabOffset |
| TubeCoupler.axialMethod | axialOffset |
| TubeCoupler.cDOverridden | overrideCD |
| TubeCoupler.cGOverridden | overrideCGX |
| TubeCoupler.massOverridden | overrideMass |
| TubeCoupler.outerRadius | innerRadius |
| TubeCoupler.outerRadiusAutomatic | innerRadius, outerRadius |
| TubeCoupler.thickness | innerRadius |

C9b informational (writing an unchanged value back):

| component | observation | detail |
|---|---|---|
| all examples | totals | 376 components, 10864 settable properties written back, 0 components rejected, 0 automatic flags flipped off |

## 6. Layer D: units and conventions

| check | n | pass | fail | info | worst rel. err | tolerance | why |
|---|---|---|---|---|---|---|---|
| core-identity \| all # OpenRocket core classes byte-identical | 1 | 1 | 0 | 0 | - | exact | proves the bridge runs the unmodified OpenRocket core build |
| core-identity \| declares build.version=# | 1 | 1 | 0 | 0 | - | exact |  |
| info \| engine | 1 | 1 | 0 | 0 | - | exact |  |
| info \| openrocketVersion | 1 | 1 | 0 | 0 | - | exact |  |
| info \| units string states SI | 1 | 1 | 0 | 0 | - | exact |  |
| units \| simulation count | 17 | 17 | 0 | 0 | - | exact |  |
| units \| launchRodLength == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| launchRodAngle == xml degrees * pi/# | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 | file stores degrees; bridge exposes radians |
| units \| launchRodDirection == xml degrees * pi/# | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 | file stores degrees; bridge exposes radians |
| units \| windSpeedAverage == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| windDirection == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| launchLatitude == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 | protocol: latitude/longitude are degrees |
| units \| launchLongitude == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| launchAltitude == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| timeStep == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| maxSimulationTime == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| units \| windSpeedDeviation == xml | 60 | 60 | 0 | 0 | 0 | rel 1e-9 or abs 1e-12 |  |
| units \| BodyTube length | 17 | 17 | 0 | 0 | 0 | rel 1e-12 |  |
| units \| BodyTube thickness | 17 | 17 | 0 | 0 | 0 | rel 1e-12 |  |
| units \| BodyTube outerRadius | 17 | 12 | 0 | 5 | 0 | rel 1e-12; 0 (bit-identical) | derived value; not a unit check (engine == reference in Layer A) |
| units \| BodyTube mass = pi*L*density | 5 | 5 | 0 | 0 | 1.96656e-15 | rel 1e-9 | closed form |
| series \| time == # | 24 | 24 | 0 | 0 | 0 | 0 (bit-identical) | time series starts at 0 for the sustainer; booster branches start at separation time |
| series \| time non-decreasing | 17 | 17 | 0 | 0 | - | exact |  |
| series \| unit | 192 | 192 | 0 | 0 | - | exact |  |
| series \| altitude == launch altitude AGL = # | 17 | 17 | 0 | 0 | 0 | abs 1e-9 |  |
| series \| latitude series in degrees | 17 | 17 | 0 | 0 | - | exact |  |
| series \| angle_of_attack in radians | 17 | 17 | 0 | 0 | - | exact |  |
| series \| stability_margin_calibers == /ref length over # samples | 17 | 17 | 0 | 0 | 0 | abs 1e-9 | sign convention: positive when CP is aft of CG |
| series \| mass == stability.compute launchMass | 11 | 11 | 0 | 0 | 0 | rel 1e-9 |  |
| series \| no exact-# placeholder: stability series is null on the rod, never # unless it is a real # | 17 | 17 | 0 | 0 | - | exact |  |
| series \| leading samples where the stability series is null | 17 | 0 | 0 | 17 | - | 0 (bit-identical) | engine now reports null instead of 0 |
| series \| sign == sign | 17 | 17 | 0 | 0 | - | exact |  |
| stability-def \| marginCalibers | 56 | 56 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| stability-def \| marginCalibersBurnout | 56 | 56 | 0 | 0 | 0 | rel 1e-12 or abs 1e-12 |  |
| stability-def \| burnout mass <= launch mass | 56 | 56 | 0 | 0 | - | exact |  |
| stability-def \| CP and CGs lie within rocket length | 56 | 56 | 0 | 0 | - | exact |  |
| conv \| absX | 1 | 1 | 0 | 0 | 0 | abs 1e-12 |  |
| conv \| absX == nose length | 1 | 1 | 0 | 0 | 0 | abs 1e-12 |  |
| conv \| length == # m | 1 | 1 | 0 | 0 | 0 | abs 1e-12 |  |
| conv \| setProperties length # m -> # m | 1 | 1 | 0 | 0 | 0 | abs 1e-12 |  |
| conv \| baseRotation set to pi/# rad reads back pi/# | 1 | 1 | 0 | 0 | 0 | rel 1e-12 |  |
| conv \| baseRotation geometry | 1 | 1 | 0 | 0 | - | exact |  |
| json \| unparsable protocol lines emitted | 1 | 1 | 0 | 0 | - | exact | EngineClient silently drops unparsable lines => the awaiting call would hang |

Facts recorded (info rows):

| group | case | check | value |
|---|---|---|---|
| units | A simple model rocket.ork | BodyTube outerRadius | automatic: file caches 0.0125, OpenRocket recomputes from the neighbouring component on load -> 0.0125 |
| units | Clustered motors.ork | BodyTube outerRadius | automatic: file caches 0.0275, OpenRocket recomputes from the neighbouring component on load -> 0.0275 |
| units | Deployable payload.ork | BodyTube outerRadius | automatic: file caches 0.0125, OpenRocket recomputes from the neighbouring component on load -> 0.0125 |
| units | Dual parachute deployment.ork | BodyTube outerRadius | automatic: file caches 0.025, OpenRocket recomputes from the neighbouring component on load -> 0.028321 |
| units | Three stage low power rocket.ork | BodyTube outerRadius | automatic: file caches 0.0125, OpenRocket recomputes from the neighbouring component on load -> 0.0125 |
| series | 3D printable nose cone and fins.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 30 |
| series | A simple model rocket.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 30 |
| series | ARC payload rocket.ork branch 0 (Payload) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 15 |
| series | Airstart timing.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 20 |
| series | Base drag hack (short-wide).ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 41 |
| series | Chute release.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 37 |
| series | Clustered motors.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 29 |
| series | Deployable payload.ork branch 0 (Deployable Payload) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 30 |
| series | Dual parachute deployment.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 32 |
| series | Parallel booster staging.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 29 |
| series | Pods--airframes and winglets.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 48 |
| series | Pods--powered with recovery deployment.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 21 |
| series | Simulation extensions.ork branch 0 (Primary stage) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 44 |
| series | Simulation scripting.ork branch 0 (Primary stage) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 44 |
| series | Three stage low power rocket.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 30 |
| series | Tube fin rocket.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 22 |
| series | Two stage high power rocket.ork branch 0 (Sustainer) | leading samples where the stability series is null (OpenRocket NaN on the rod) | 14 |

## 6b. Layer E: regression tests for the engine fixes

Each test below failed (or could not exist) against the previous engine jar; the oracle for E1/E3/E5 is the independent reference harness (E5: `ref.SeededRunner`), for E8 the density table in the vendored OpenRocket source.

| group | case | check | expected | actual | rel. err | status |
|---|---|---|---|---|---|---|
| E1 flight after 5+ reads | Two stage high power rocket.ork sim0 | maxAltitude == reference (untouched document) | 674.938 | 674.9378774340221 | 0 | PASS |
| E1 flight after 5+ reads | Two stage high power rocket.ork sim0 | flightTime == reference | 64.603 | 64.6029519113177 | 0 | PASS |
| E1 flight after 5+ reads | Two stage high power rocket.ork sim0 | flight branches (staging) == reference | 2 | 2 |  | PASS |
| E1 flight after 5+ reads | Two stage high power rocket.ork | two stage example: apogee ~675 m and 2 branches (sim 0, calm) |  | apogee 674.9378774340221 m, 2 branches |  | PASS |
| E1 stage properties | Two stage high power rocket.ork | stage numbers / active flags unchanged between two further reads (no --stageNumber side effect) | [["2d904dcd-83d3-4d14-b2df-a21cf2f7a4ba",0,true,null],["780d8095-5117-4ea8-bf48-4850e517fc1e",1,true,null]] | [["2d904dcd-83d3-4d14-b2df-a21cf2f7a4ba",0,true,null],["780d8095-5117-4ea8-bf48-4850e517fc1e",1,true,null]] |  | PASS |
| E1 saved file | Two stage high power rocket.ork | <stage number=...> sequence equals the original file | 0,1,0,1 | 0,1,0,1 |  | PASS |
| E1 saved file | Two stage high power rocket.ork | <separationconfiguration> block count equals the original | 2 | 2 |  | PASS |
| E1 saved file | Two stage high power rocket.ork sim0 | maxAltitude after save+open == reference | 674.938 | 674.9378774340221 | 0 | PASS |
| E1 saved file | Two stage high power rocket.ork sim0 | branches after save+open | 2 | 2 |  | PASS |
| E1 flight after 5+ reads | Three stage low power rocket.ork sim0 | maxAltitude == reference (untouched document) | 268.987 | 268.9873228949664 | 0 | PASS |
| E1 flight after 5+ reads | Three stage low power rocket.ork sim0 | flightTime == reference | 72.1982 | 72.19821786415268 | 0 | PASS |
| E1 flight after 5+ reads | Three stage low power rocket.ork sim0 | flight branches (staging) == reference | 3 | 3 |  | PASS |
| E1 stage properties | Three stage low power rocket.ork | stage numbers / active flags unchanged between two further reads (no --stageNumber side effect) | [["44e49235-fcdb-4c70-97f4-f3a2016d1a91",0,true,null],["dbe6ebc5-bb5a-4a06-905d-c4d0ab915845",1,true,null],["63753645-a618-447f-8ab8-8e957a5ea0c3",2,true,null]] | [["44e49235-fcdb-4c70-97f4-f3a2016d1a91",0,true,null],["dbe6ebc5-bb5a-4a06-905d-c4d0ab915845",1,true,null],["63753645-a618-447f-8ab8-8e957a5 |  | PASS |
| E1 saved file | Three stage low power rocket.ork | <stage number=...> sequence equals the original file | 0,1,2,0,1,2,0,1,2 | 0,1,2,0,1,2,0,1,2 |  | PASS |
| E1 saved file | Three stage low power rocket.ork | <separationconfiguration> block count equals the original | 0 | 0 |  | PASS |
| E1 saved file | Three stage low power rocket.ork sim0 | maxAltitude after save+open == reference | 268.987 | 268.9873228949664 | 0 | PASS |
| E1 saved file | Three stage low power rocket.ork sim0 | branches after save+open | 3 | 3 |  | PASS |
| E1 flight after 5+ reads | Parallel booster staging.ork sim0 | maxAltitude == reference (untouched document) | 1120.6 | 1120.5975487444905 | 0 | PASS |
| E1 flight after 5+ reads | Parallel booster staging.ork sim0 | flightTime == reference | 224.357 | 224.3571190384995 | 0 | PASS |
| E1 flight after 5+ reads | Parallel booster staging.ork sim0 | flight branches (staging) == reference | 2 | 2 |  | PASS |
| E1 stage properties | Parallel booster staging.ork | stage numbers / active flags unchanged between two further reads (no --stageNumber side effect) | [["e8f25deb-6885-453c-afb4-a4a38f413341",0,true,null],["d2de0559-b136-4ffd-9789-5c835f54d3b6",1,true,null]] | [["e8f25deb-6885-453c-afb4-a4a38f413341",0,true,null],["d2de0559-b136-4ffd-9789-5c835f54d3b6",1,true,null]] |  | PASS |
| E1 saved file | Parallel booster staging.ork | <stage number=...> sequence equals the original file | 0,1,0,1 | 0,1,0,1 |  | PASS |
| E1 saved file | Parallel booster staging.ork | <separationconfiguration> block count equals the original | 1 | 1 |  | PASS |
| E1 saved file | Parallel booster staging.ork sim0 | maxAltitude after save+open == reference | 1120.6 | 1120.5975487444905 | 0 | PASS |
| E1 saved file | Parallel booster staging.ork sim0 | branches after save+open | 2 | 2 |  | PASS |
| E1 flight after 5+ reads | Pods--powered with recovery deployment.ork sim0 | maxAltitude == reference (untouched document) | 281.874 | 281.87352174158957 | 0 | PASS |
| E1 flight after 5+ reads | Pods--powered with recovery deployment.ork sim0 | flightTime == reference | 64.4378 | 64.43781226595243 | 0 | PASS |
| E1 flight after 5+ reads | Pods--powered with recovery deployment.ork sim0 | flight branches (staging) == reference | 2 | 2 |  | PASS |
| E1 stage properties | Pods--powered with recovery deployment.ork | stage numbers / active flags unchanged between two further reads (no --stageNumber side effect) | [["52db2af4-4a91-4731-ba60-49237e422a44",0,true,null],["6cf2dfef-8bbd-4664-9879-a8d88377b44f",1,true,null],["f29f9f1e-f4cb-4cf0-94d1-46dc0ab5e42a",1,null,null],["ae2df85b-ae55-4724-b1d5-948cbdd4be57",1,null,null],["1bb042b9-4024-4309-9a80-406ec50b80c8",1,null,null]] | [["52db2af4-4a91-4731-ba60-49237e422a44",0,true,null],["6cf2dfef-8bbd-4664-9879-a8d88377b44f",1,true,null],["f29f9f1e-f4cb-4cf0-94d1-46dc0ab |  | PASS |
| E1 saved file | Pods--powered with recovery deployment.ork | <stage number=...> sequence equals the original file | 0,1,0,1,0,1,0,1 | 0,1,0,1,0,1,0,1 |  | PASS |
| E1 saved file | Pods--powered with recovery deployment.ork | <separationconfiguration> block count equals the original | 4 | 4 |  | PASS |
| E1 saved file | Pods--powered with recovery deployment.ork sim0 | maxAltitude after save+open == reference | 281.874 | 281.87352174158957 | 0 | PASS |
| E1 saved file | Pods--powered with recovery deployment.ork sim0 | branches after save+open | 2 | 2 |  | PASS |
| E2 wire | motors.search x 14 queries + 4 filters | no raw stdout line that fails JSON.parse (was: bare Infinity, call hung forever) |  | 1314 motors, 0 bad lines  |  | PASS |
| E2 wire | motors.search | every delay is a finite number or null (never Infinity/NaN/string) |  | 2294 numeric delays, 283 null (plugged), 0 other |  | PASS |
| E2 wire | motors.search | plugged motors exist in the sweep and are reported as null |  | 283 |  | PASS |
| E2 wire | fresh EngineClient | call("engine.info") as the very first call resolves |  | {"engine":"OpenRocket","openrocketVersion":"24.12","bridgeVersion":"1.0.0","java":"22.0.2","units":"SI (m, kg, s, rad, K |  | PASS |
| E3 series | A simple model rocket.ork sim0 | NaN samples in reference == null samples in engine (count) | 997 | 997 |  | PASS |
| E3 series | A simple model rocket.ork sim0 | NaN reported as 0 (the old behaviour) -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | A simple model rocket.ork sim0 | null where the reference has a number -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | A simple model rocket.ork | the sweep actually contains NaN samples (stability on the rod) |  | 997 |  | PASS |
| E3 series | A simple model rocket.ork | stability_margin_calibers[0] is null on the rod (not 0) |  | null |  | PASS |
| E3 series | Dual parachute deployment.ork sim0 | NaN samples in reference == null samples in engine (count) | 3117 | 3117 |  | PASS |
| E3 series | Dual parachute deployment.ork sim0 | NaN reported as 0 (the old behaviour) -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | Dual parachute deployment.ork sim0 | null where the reference has a number -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | Dual parachute deployment.ork | the sweep actually contains NaN samples (stability on the rod) |  | 3117 |  | PASS |
| E3 series | Dual parachute deployment.ork | stability_margin_calibers[0] is null on the rod (not 0) |  | null |  | PASS |
| E3 series | Two stage high power rocket.ork sim0 | NaN samples in reference == null samples in engine (count) | 2097 | 2097 |  | PASS |
| E3 series | Two stage high power rocket.ork sim0 | NaN reported as 0 (the old behaviour) -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | Two stage high power rocket.ork sim0 | null where the reference has a number -> must be 0 samples | 0 | 0 |  | PASS |
| E3 series | Two stage high power rocket.ork | the sweep actually contains NaN samples (stability on the rod) |  | 2097 |  | PASS |
| E3 series | Two stage high power rocket.ork | stability_margin_calibers[0] is null on the rod (not 0) |  | null |  | PASS |
| E4 atomic add | unknown property | rejected with -32602 |  | -32602 Unknown property 'noSuchProperty' on MassComponent. Valid: [aerodynamic, after, angleOffset, autoRadius, axialFront, axialMethod, axi |  | PASS |
| E4 atomic add | unknown property | component count unchanged (was +1 half-created component) | 7 | 7 |  | PASS |
| E4 atomic add | invalid enum value | rejected with -32602 |  | -32602 Invalid value 'NOT_A_METHOD' for 'axialMethod'. Valid: [ABSOLUTE, AFTER, TOP, MIDDLE, BOTTOM] |  | PASS |
| E4 atomic add | invalid enum value | component count unchanged | 7 | 7 |  | PASS |
| E4 atomic add | read-only property | rejected with -32602 |  | -32602 Property 'sectionMass' is read-only |  | PASS |
| E4 atomic add | read-only property | component count unchanged | 7 | 7 |  | PASS |
| E4 atomic set | valid + unknown | rejected with -32602 |  | -32602 Unknown property 'noSuchProperty' on BodyTube. Valid: [aerodynamic, aftRadius, aftRadiusAutomatic, after, angleOffset, axialFront, ax |  | PASS |
| E4 atomic set | valid + bad material | rejected with -32602 |  | -32602 Unknown material 'No such material'. Valid: [ABS - 100% infill, Acrylic, Aluminum, Balsa, Basswood, Birch, Blue tube, Brass, Carbon f |  | PASS |
| E4 atomic set | valid + read-only | rejected with -32602 |  | -32602 Property 'mass' is read-only |  | PASS |
| E4 atomic set | three rejected requests | design completely unchanged (was: length 0.3 -> 0.123 stuck) |  |  |  | PASS |
| E4 atomic options | valid + unknown | rejected with -32602 |  | -32602 Unknown property 'noSuchOption' on SimulationOptions. Valid: [geodeticComputation, iSAAtmosphere, launchAltitude, launchIntoWind, lau |  | PASS |
| E4 atomic options | valid + unknown | options unchanged (launchRodLength not applied) | {"geodeticComputation":"SPHERICAL","iSAAtmosphere":true,"launchAltitude":0,"launchIntoWind":true,"launchLatitude":28.61,"launchLongitude":-80.6,"launchPressure":101325,"launchRodAngle":0,"launchRodDirection":1.5707963267948966,"launchRodLength":1,"launchTemperature":288.15,"maxSimulationTime":1200,"… | {"geodeticComputation":"SPHERICAL","iSAAtmosphere":true,"launchAltitude":0,"launchIntoWind":true,"launchLatitude":28.61,"launchLongitude":-8 |  | PASS |
| E4 idempotent | BodyTube (automatic outer radius) | writing all 27 current values changes nothing (incl. outerRadiusAutomatic / filled) |  |  |  | PASS |
| E4 idempotent | BodyTube | explicit outerRadiusAutomatic:false is honoured | false | false |  | PASS |
| E5 seeds | A simple model rocket | the stored wind really is turbulent (sigma > 0) |  | sigma=0.2 intensity=0.1 |  | PASS |
| E5 vs oracle | A simple model rocket | seed 4242: maxAltitude | 50.6969 | 50.69685770500918 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4242: maxVelocity | 29.2517 | 29.25168078221314 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4242: flightTime | 15.9144 | 15.914410583451717 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4242: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | A simple model rocket | seed 4242: max relative error over every series sample (12369) | 0 | 0 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4243: maxAltitude | 50.4674 | 50.46743545267382 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4243: maxVelocity | 29.2181 | 29.218117481408612 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4243: flightTime | 15.8535 | 15.853515763270599 | 0 | PASS |
| E5 vs oracle | A simple model rocket | seed 4243: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | A simple model rocket | seed 4243: max relative error over every series sample (13851) | 0 | 0 | 0 | PASS |
| E5 repeatability | A simple model rocket | engine: same seed twice -> identical maxAltitude (bit-for-bit) | 50.6969 | 50.69685770500918 |  | PASS |
| E5 repeatability | A simple model rocket | engine: same seed twice -> identical altitude series | [0,0,0,0,0,0.000034139255509869494,0.0004599758670228629,0.001856264078602865,0.004802088158929205,0.0060746069894579,0.008380403131991869,0.012875378914888401,0.022302704075062088,0.03576082595554037,0.057826300127082834,0.08289220152138133,0.11474210492938022,0.15435834831471967,0.1974664857161335… | [0,0,0,0,0,0.000034139255509869494,0.0004599758670228629,0.001856264078602865,0.004802088158929205,0.0060746069894579,0.008380403131991869,0 |  | PASS |
| E5 repeatability | A simple model rocket | oracle: same seed twice -> identical maxAltitude (oracle is deterministic) | 50.6969 | 50.69685770500918 |  | PASS |
| E5 seeds differ | A simple model rocket | seed 4243 gives a different flight than 4242 (turbulence really depends on the seed) |  | 50.69685770500918 vs 50.46743545267382 |  | PASS |
| E5 seeds | Two stage high power rocket | the stored wind really is turbulent (sigma > 0) |  | sigma=0.19982688 intensity=0.1 |  | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4242: maxAltitude | 674.466 | 674.4661504999498 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4242: maxVelocity | 158.477 | 158.47734973574995 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4242: flightTime | 63.7779 | 63.777936674601214 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4242: branch count | 2 | 2 |  | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4242: max relative error over every series sample (31179) | 0 | 0 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4243: maxAltitude | 675.021 | 675.0207264395632 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4243: maxVelocity | 158.908 | 158.90794026413573 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4243: flightTime | 64.4477 | 64.44770354926125 | 0 | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4243: branch count | 2 | 2 |  | PASS |
| E5 vs oracle | Two stage high power rocket | seed 4243: max relative error over every series sample (30096) | 0 | 0 | 0 | PASS |
| E5 repeatability | Two stage high power rocket | engine: same seed twice -> identical maxAltitude (bit-for-bit) | 674.466 | 674.4661504999498 |  | PASS |
| E5 repeatability | Two stage high power rocket | engine: same seed twice -> identical altitude series | [0,0.0012659338338663893,0.031461921603598474,0.0736786561729402,0.18408312631485868,0.3357124581351395,0.6345143150673568,0.8223840148771367,1.1530987857148145,1.543008089007292,1.8635535066720255,2.181292607210019,2.4838419263270595,2.7982469835245225,3.1115104000889087,3.698839095066046,4.6755933… | [0,0.0012659338338663893,0.031461921603598474,0.0736786561729402,0.18408312631485868,0.3357124581351395,0.6345143150673568,0.822384014877136 |  | PASS |
| E5 repeatability | Two stage high power rocket | oracle: same seed twice -> identical maxAltitude (oracle is deterministic) | 674.466 | 674.4661504999498 |  | PASS |
| E5 seeds differ | Two stage high power rocket | seed 4243 gives a different flight than 4242 (turbulence really depends on the seed) |  | 674.4661504999498 vs 675.0207264395632 |  | PASS |
| E5 seeds | Dual parachute deployment | the stored wind really is turbulent (sigma > 0) |  | sigma=0.2 intensity=0.1 |  | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4242: maxAltitude | 592.843 | 592.8432266639785 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4242: maxVelocity | 135.399 | 135.39873803858674 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4242: flightTime | 64.6036 | 64.60357396264313 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4242: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4242: max relative error over every series sample (28443) | 0 | 0 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4243: maxAltitude | 592.77 | 592.7698000974233 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4243: maxVelocity | 135.393 | 135.39253228673638 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4243: flightTime | 65.3914 | 65.39138750983156 | 0 | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4243: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | Dual parachute deployment | seed 4243: max relative error over every series sample (28272) | 0 | 0 | 0 | PASS |
| E5 repeatability | Dual parachute deployment | engine: same seed twice -> identical maxAltitude (bit-for-bit) | 592.843 | 592.8432266639785 |  | PASS |
| E5 repeatability | Dual parachute deployment | engine: same seed twice -> identical altitude series | [0,0.00010176747864063437,0.001126531761356712,0.005009982106932518,0.01386714748948361,0.03506365745462861,0.056990786795219475,0.08270165242394328,0.11116899204723146,0.14213419026941299,0.17647217932191578,0.2084262268361112,0.24370481866558316,0.2820205836019734,0.3231853893852715,0.367067179069… | [0,0.00010176747864063437,0.001126531761356712,0.005009982106932518,0.01386714748948361,0.03506365745462861,0.056990786795219475,0.082701652 |  | PASS |
| E5 repeatability | Dual parachute deployment | oracle: same seed twice -> identical maxAltitude (oracle is deterministic) | 592.843 | 592.8432266639785 |  | PASS |
| E5 seeds differ | Dual parachute deployment | seed 4243 gives a different flight than 4242 (turbulence really depends on the seed) |  | 592.8432266639785 vs 592.7698000974233 |  | PASS |
| E5 seeds | Clustered motors | the stored wind really is turbulent (sigma > 0) |  | sigma=0.2 intensity=0.1 |  | PASS |
| E5 vs oracle | Clustered motors | seed 4242: maxAltitude | 57.9657 | 57.96565885187284 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4242: maxVelocity | 32.3958 | 32.39582066034963 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4242: flightTime | 13.7627 | 13.762696737556007 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4242: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | Clustered motors | seed 4242: max relative error over every series sample (8892) | 0 | 0 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4243: maxAltitude | 57.8352 | 57.83516928479198 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4243: maxVelocity | 32.3576 | 32.357612173663114 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4243: flightTime | 13.7362 | 13.736188724825812 | 0 | PASS |
| E5 vs oracle | Clustered motors | seed 4243: branch count | 1 | 1 |  | PASS |
| E5 vs oracle | Clustered motors | seed 4243: max relative error over every series sample (8664) | 0 | 0 | 0 | PASS |
| E5 repeatability | Clustered motors | engine: same seed twice -> identical maxAltitude (bit-for-bit) | 57.9657 | 57.96565885187284 |  | PASS |
| E5 repeatability | Clustered motors | engine: same seed twice -> identical altitude series | [0,0,0,0,0,0.0000689436675330257,0.0006619106660270368,0.0024135195650741336,0.005958781671287514,0.007467102366556408,0.010180892683442732,0.015423855808005905,0.02630599144914482,0.04170315575393538,0.06677246328037845,0.09510580442385042,0.13097435674414393,0.17545594476056964,0.2237458546535548,… | [0,0,0,0,0,0.0000689436675330257,0.0006619106660270368,0.0024135195650741336,0.005958781671287514,0.007467102366556408,0.010180892683442732, |  | PASS |
| E5 repeatability | Clustered motors | oracle: same seed twice -> identical maxAltitude (oracle is deterministic) | 57.9657 | 57.96565885187284 |  | PASS |
| E5 seeds differ | Clustered motors | seed 4243 gives a different flight than 4242 (turbulence really depends on the seed) |  | 57.96565885187284 vs 57.83516928479198 |  | PASS |
| E6 plugged | config.list | motor entry has delay null and plugged true |  | {"mountId":"Inner Tube","mountComponentId":"0e91b531-f5cb-4b5e-b85c-c59062bb81a0","mountName":"Inner Tube","motor":"C6","digest":"c8743ef3fa |  | PASS |
| E6 plugged | sim.run | simulation runs to completion with a finite apogee |  | 63.33830649291423 |  | PASS |
| E6 plugged | events | no EJECTION_CHARGE event (plugged) |  | LAUNCH,IGNITION,LIFTOFF,LAUNCHROD,BURNOUT,APOGEE,GROUND_HIT,SIMULATION_END |  | PASS |
| E6 plugged | events | burnout happens and the rocket reaches the ground (GROUND_HIT or END) |  | LAUNCH,IGNITION,LIFTOFF,LAUNCHROD,BURNOUT,APOGEE,GROUND_HIT,SIMULATION_END |  | PASS |
| E6 plugged | control rocket (delay 7 s) | has an ejection charge event |  | 8.86 |  | PASS |
| E6 plugged | plugged vs delay 7 s (ejection after apogee) | maxAltitude identical (flights coincide until ejection) | 63.3383 | 63.33830649291423 | 0 | PASS |
| E6 plugged | descent | ballistic descent lands faster than the control with parachute |  | 26.832431793772486 vs 7.152349685278684 m/s |  | PASS |
| E6b new rocket | config.list | exactly one configuration and it is selected |  | [["[No motors]",true]] |  | PASS |
| E6b assign | config.list after assign (no configId) | a configuration now lists the motor |  | [["[C6-5]",true]] |  | PASS |
| E6b assign | returned summary | hasMotors true and launchMass increased by the motor launch mass |  | 0.16095625919595283 -> 0.18405625919595284 (+0.0231) |  | PASS |
| E6b assign | sim.run | a simulation on that configuration flies (apogee > 10 m) and has a BURNOUT |  | 63.33830649291423 |  | PASS |
| E6b clear | motors.clear without configId | summary hasMotors false and launchMass back to the motorless value |  | 0.16095625919595283 vs 0.16095625919595283 |  | PASS |
| E6b clear | config.list after clear | no configuration lists a motor |  | [["[No motors]",false]] |  | PASS |
| E7 deploy | read back | deployEvent=ALTITUDE, deployAltitude=300, deployDelay=0 |  | ["ALTITUDE",300,0] |  | PASS |
| E7 deploy | ALTITUDE 300 m | a recovery deployment event exists |  | LAUNCH,IGNITION,LIFTOFF,LAUNCHROD,BURNOUT,APOGEE,RECOVERY_DEVICE_DEPLOYMENT,GROUND_HIT,SIMULATION_END |  | PASS |
| E7 deploy | ALTITUDE 300 m | altitude at the deployment event (m, interpolated from series) | 300 | 299.876738647155 | 4.10871e-4 | PASS |
| E7 deploy | ALTITUDE 300 m | apogee exceeds 300 m so the rocket descends through the trigger altitude |  | 436.0421387590072 |  | PASS |
| E7 deploy | ALTITUDE 100 m | altitude at the deployment event (m) | 100 | 99.90679976998713 | 9.32002e-4 | PASS |
| E7 deploy | ALTITUDE 300 vs 100 m | maxAltitude unchanged (the chute is only opened on the way down) |  | 436.0421387590072 vs 436.0421387590072 |  | PASS |
| E7 deploy | ALTITUDE 300 vs 100 m | deployment event time later for the lower trigger altitude |  | 22.63315272229182 vs 45.133152722293666 |  | PASS |
| E7 deploy | ALTITUDE 300 vs 100 m | lower trigger altitude => less time under canopy => flightTime shorter |  | flightTime 59.20841759142687 -> 57.41108370581527 |  | PASS |
| E7 deploy | ALTITUDE 300 vs 100 m | impact velocity equal (canopy reaches terminal velocity before 100 m, so the trigger altitude no longer matters) | 8.15415 | 8.154149549091445 | 3.72026e-9 | PASS |
| E7 deploy | APOGEE | deployment at apogee (within 0.1 s) |  | 7.603499999999926 vs apogee 7.602499999999925 |  | PASS |
| E7 deploy | APOGEE + 3 s delay | deployment time - apogee time (s) | 3 | 2.999999999999999 | 2.96059e-16 | PASS |
| E7 deploy | NEVER | no deployment event and a faster impact than with APOGEE deployment |  | NEVER 12.322361721143292 vs APOGEE 8.154149638067375 m/s |  | PASS |
| E7 deploy | diameter 0.3 -> 0.6 m | impact velocity drops by about half (v ~ 1/sqrt(A)... ratio between 0.4 and 0.65 of the 0.3 m canopy) |  | 8.154149638067375 -> 4.197971798355106 |  | PASS |
| E8 material | BodyTube | material is an enum with the database list and a current value |  | Cardboard in 31 options |  | PASS |
| E8 material | density source | densities of the option materials found in the OpenRocket source table (Databases.java) |  | known: Styrofoam (generic EPS)=20, Depron (XPS)=40, Balsa=170, Cork=240, Spruce=450, Basswood=500, Pine=530, Plywood (birch)=630, Birch=670, |  | PASS |
| E8 material | BodyTube | material reads back (Balsa) | Balsa | Balsa |  | PASS |
| E8 material | BodyTube | material reads back (Aluminum) | Aluminum | Aluminum |  | PASS |
| E8 material | BodyTube Balsa -> Aluminum | component mass ratio == density ratio (densities from the OpenRocket source table, not from the engine) | 15.8824 | 15.88235294117647 | 1.11845e-16 | PASS |
| E8 material | BodyTube Balsa -> Aluminum | rocket launchMass change == component mass change (kg) | 0.381515 | 0.38151501185194464 | 1.45502e-16 | PASS |
| E8 material | BodyTube Balsa -> Aluminum | heavier tube lowers the apogee (same motor, same drag) |  | 413.18352009349 -> 344.75680554868006 |  | PASS |
| E8 material | BodyTube Aluminum -> Balsa | switching back restores the mass exactly | 0.0256354 | 0.025635396053292722 | 0 | PASS |
| E8 material | BodyTube Aluminum -> Balsa | switching back restores the apogee exactly | 413.184 | 413.18352009349 | 0 | PASS |
| E8 material | A simple model rocket.ork | all 10 component materials are contained in their own options list |  | 0 missing |  | PASS |
| E9 wind | A simple model rocket sim0 | options identical after repeated reads | {"geodeticComputation":"FLAT","iSAAtmosphere":true,"launchAltitude":0,"launchIntoWind":true,"launchLatitude":45,"launchLongitude":0,"launchPressure":101325,"launchRodAngle":0,"launchRodDirection":1.5707963267948966,"launchRodLength":1,"launchTemperature":288.15,"maxSimulationTime":1200,"maximumStepA… | {"geodeticComputation":"FLAT","iSAAtmosphere":true,"launchAltitude":0,"launchIntoWind":true,"launchLatitude":45,"launchLongitude":0,"launchP |  | PASS |
| E9 wind | A simple model rocket sim0 | windSpeedAverage written and read back (m/s) | 4.5 | 4.5 | 0 | PASS |
| E9 wind | A simple model rocket sim0 | windDirection written and read back (rad) | 1 | 1 | 0 | PASS |
| E9 wind | options | the wind-model type is exposed (so the check below is meaningful) |  | geodeticComputation,iSAAtmosphere,launchAltitude,launchIntoWind,launchLatitude,launchLongitude,launchPressure,launchRodAngle,launchRodDirect |  | PASS |
| E9 wind | A simple model rocket sim0 | windModelType unchanged by wind-option writes | AVERAGE | AVERAGE |  | PASS |

## 6c. Layer F: design features (instances, pods, clusters, comments, presets, freeform fins, stage separation, ignition)

Each feature is driven through the real JSON-RPC client. Where a number is involved the oracle is `ref.FeatureProbe` in the independent reference harness, which builds the same design (or reads the saved `.ork`) through the OpenRocket core API only; tolerance 1e-9 relative (the JSON round trip of doubles). Invalid edits are asserted to be rejected with the design unchanged.

| group | checks | pass | fail |
|---|---|---|---|
| F1 exposure | 16 | 16 | 0 |
| F1 lug x1 vs core | 10 | 10 | 0 |
| F1 instances array | 14 | 14 | 0 |
| F1 lug x4 vs core | 10 | 10 | 0 |
| F1 physics | 5 | 5 | 0 |
| F1 save | 2 | 2 | 0 |
| F1 validation | 6 | 6 | 0 |
| F2 pod x1 vs core | 10 | 10 | 0 |
| F2 pods | 19 | 19 | 0 |
| F2 pod x3 vs core | 10 | 10 | 0 |
| F2 physics | 1 | 1 | 0 |
| F2 save | 1 | 1 | 0 |
| F3 exposure | 6 | 6 | 0 |
| F3 single vs core | 10 | 10 | 0 |
| F3 cluster | 14 | 14 | 0 |
| F3 3-ring vs core | 10 | 10 | 0 |
| F3 physics | 2 | 2 | 0 |
| F3 validation | 3 | 3 | 0 |
| F3 save | 1 | 1 | 0 |
| F4 exposure | 4 | 4 | 0 |
| F4 write | 2 | 2 | 0 |
| F4 save | 3 | 3 | 0 |
| F5 node | 1 | 1 | 0 |
| F5 list | 7 | 7 | 0 |
| F5 apply | 14 | 14 | 0 |
| F5 save | 2 | 2 | 0 |
| F5 clear | 1 | 1 | 0 |
| F5 catalogue | 30 | 30 | 0 |
| F5 errors | 4 | 4 | 0 |
| F6 read | 3 | 3 | 0 |
| F6 errors | 3 | 3 | 0 |
| F6 convert | 16 | 16 | 0 |
| F6 write | 14 | 14 | 0 |
| F6 invalid | 14 | 14 | 0 |
| F6 save | 12 | 12 | 0 |
| F7 list | 4 | 4 | 0 |
| F7 flight | 5 | 5 | 0 |
| F7 set | 6 | 6 | 0 |
| F7 isolation | 1 | 1 | 0 |
| F7 invalid | 8 | 8 | 0 |
| F7 save | 4 | 4 | 0 |
| F8 list | 1 | 1 | 0 |
| F8 ignition default vs core | 10 | 10 | 0 |
| F8 setIgnition | 5 | 5 | 0 |
| F8 ignition LAUNCH+1 s vs core | 10 | 10 | 0 |
| F8 flight | 2 | 2 | 0 |
| F8 assign | 3 | 3 | 0 |
| F8 invalid | 8 | 8 | 0 |
| F8 save | 2 | 2 | 0 |
| F8 two stage | 3 | 3 | 0 |
| F9 catalogue | 1 | 1 | 0 |
| F9 coverage | 71 | 71 | 0 |

| group | case | check | expected | actual | rel. err | status |
|---|---|---|---|---|---|---|
| F1 lug x1 vs core | LaunchLug x1 | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | stability.launchCgX == core | 0.377501 | 0.37750055568711754 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | stability.launchMass == core | 0.183918 | 0.1839175865479513 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | stability.burnoutMass == core | 0.171438 | 0.1714375865479513 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | stability.marginCalibers == core | 1.5343 | 1.5343040938028463 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | flight.maxAltitude == core | 44.0447 | 44.04466611650175 | 3.96855e-14 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | flight.maxVelocity == core | 21.4527 | 21.452738133466934 | 1.20230e-13 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | flight.timeToApogee == core | 3.90766 | 3.9076626297131907 | 1.08724e-11 | PASS |
| F1 lug x1 vs core | LaunchLug x1 | flight.flightTime == core | 10.469 | 10.469047789380015 | 1.42189e-13 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.launchCgX == core | 0.380781 | 0.38078128073074236 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.launchMass == core | 0.186802 | 0.1868015686039467 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.burnoutMass == core | 0.174322 | 0.1743215686039467 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.marginCalibers == core | 1.46869 | 1.46868959293035 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | flight.maxAltitude == core | 42.4725 | 42.472495323540876 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | flight.maxVelocity == core | 20.8266 | 20.826641739182374 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | flight.timeToApogee == core | 3.87267 | 3.872665362151201 | 0 | PASS |
| F1 lug x4 vs core | LaunchLug x4 | flight.flightTime == core | 10.1241 | 10.124099514520509 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.launchCgX == core | 0.38078 | 0.380780485805743 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.launchMass == core | 0.189045 | 0.18904466575860984 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.burnoutMass == core | 0.176565 | 0.17656466575860985 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.marginCalibers == core | 1.46871 | 1.4687054914303377 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F2 pod x1 vs core | PodSet x1 | flight.maxAltitude == core | 40.5678 | 40.5677740321021 | 9.40553e-14 | PASS |
| F2 pod x1 vs core | PodSet x1 | flight.maxVelocity == core | 20.1403 | 20.140280243357036 | 1.53467e-14 | PASS |
| F2 pod x1 vs core | PodSet x1 | flight.timeToApogee == core | 3.78468 | 3.784679277632247 | 1.29073e-15 | PASS |
| F2 pod x1 vs core | PodSet x1 | flight.flightTime == core | 9.75318 | 9.753176355236878 | 9.50724e-14 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.launchCgX == core | 0.386482 | 0.38648213069705784 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.launchMass == core | 0.201221 | 0.20122147888392386 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.burnoutMass == core | 0.188741 | 0.18874147888392387 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.marginCalibers == core | 1.35467 | 1.3546725936040405 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F2 pod x3 vs core | PodSet x3 | flight.maxAltitude == core | 33.6712 | 33.67121714215265 | 2.95433e-15 | PASS |
| F2 pod x3 vs core | PodSet x3 | flight.maxVelocity == core | 17.5972 | 17.597172423545576 | 4.03782e-16 | PASS |
| F2 pod x3 vs core | PodSet x3 | flight.timeToApogee == core | 3.53659 | 3.536587756914309 | 5.02280e-16 | PASS |
| F2 pod x3 vs core | PodSet x3 | flight.flightTime == core | 8.21095 | 8.21095032457743 | 5.84118e-15 | PASS |
| F3 single vs core | C6 single | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F3 single vs core | C6 single | stability.launchCgX == core | 0.377645 | 0.377645054905091 | 0 | PASS |
| F3 single vs core | C6 single | stability.launchMass == core | 0.182956 | 0.18295625919595282 | 0 | PASS |
| F3 single vs core | C6 single | stability.burnoutMass == core | 0.170476 | 0.17047625919595283 | 0 | PASS |
| F3 single vs core | C6 single | stability.marginCalibers == core | 1.53141 | 1.5314141094433775 | 0 | PASS |
| F3 single vs core | C6 single | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F3 single vs core | C6 single | flight.maxAltitude == core | 44.7036 | 44.70360217622472 | 7.16525e-13 | PASS |
| F3 single vs core | C6 single | flight.maxVelocity == core | 21.6678 | 21.66775063105697 | 1.68554e-13 | PASS |
| F3 single vs core | C6 single | flight.timeToApogee == core | 3.91797 | 3.9179667288470283 | 1.13916e-10 | PASS |
| F3 single vs core | C6 single | flight.flightTime == core | 10.6182 | 10.618229355551234 | 1.33968e-12 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.launchCgX == core | 0.405727 | 0.4057266705964079 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.launchMass == core | 0.230118 | 0.23011795804252558 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.burnoutMass == core | 0.192678 | 0.19267795804252555 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.marginCalibers == core | 0.969782 | 0.9697817956170396 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | flight.maxAltitude == core | 192.209 | 192.20860675205572 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | flight.maxVelocity == core | 67.5339 | 67.53388363524962 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | flight.timeToApogee == core | 5.75827 | 5.7582673187556335 | 0 | PASS |
| F3 3-ring vs core | C6 3-ring | flight.flightTime == core | 32.1609 | 32.16088720172984 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.launchCgX == core | 0.377645 | 0.377645054905091 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.launchMass == core | 0.182956 | 0.18295625919595282 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.burnoutMass == core | 0.170476 | 0.17047625919595283 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.marginCalibers == core | 1.53141 | 1.5314141094433775 | 0 | PASS |
| F6 convert | conversion does not change physics | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F6 convert | conversion does not change physics | flight.maxAltitude == core | 44.7036 | 44.70360217619269 | 0 | PASS |
| F6 convert | conversion does not change physics | flight.maxVelocity == core | 21.6678 | 21.66775063106062 | 0 | PASS |
| F6 convert | conversion does not change physics | flight.timeToApogee == core | 3.91797 | 3.917966728400708 | 0 | PASS |
| F6 convert | conversion does not change physics | flight.flightTime == core | 10.6182 | 10.618229355537009 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.launchCgX == core | 0.377645 | 0.377645054905091 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.launchMass == core | 0.182956 | 0.18295625919595282 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.burnoutMass == core | 0.170476 | 0.17047625919595283 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.marginCalibers == core | 1.53141 | 1.5314141094433775 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | flight.maxAltitude == core | 44.7036 | 44.70360217619269 | 7.16525e-13 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | flight.maxVelocity == core | 21.6678 | 21.66775063106062 | 1.68554e-13 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | flight.timeToApogee == core | 3.91797 | 3.917966728400708 | 1.13916e-10 | PASS |
| F8 ignition default vs core | C6 AUTOMATIC/0 | flight.flightTime == core | 10.6182 | 10.618229355537009 | 1.33968e-12 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.cpX == core | 0.454216 | 0.45421576037725986 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.launchCgX == core | 0.377645 | 0.377645054905091 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.launchMass == core | 0.182956 | 0.18295625919595282 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.burnoutMass == core | 0.170476 | 0.17047625919595283 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.marginCalibers == core | 1.53141 | 1.5314141094433775 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | stability.cnAlpha == core | 22.6008 | 22.600776138409955 | 0 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | flight.maxAltitude == core | 44.6967 | 44.696718638385185 | 1.23996e-14 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | flight.maxVelocity == core | 21.6032 | 21.603166143833416 | 5.24606e-14 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | flight.timeToApogee == core | 4.91917 | 4.919169202883062 | 6.98746e-14 | PASS |
| F8 ignition LAUNCH+1 s vs core | C6 LAUNCH/1 s | flight.flightTime == core | 11.6166 | 11.616567908572211 | 1.25391e-14 | PASS |

## 7. Bridge / engine defects: status after the engine fixes (verification/ owns no engine code)

The first run found 8 defects (listed with the test that pins each fix). The engine owner fixed them; every row below is now a PASSING regression test (Layer E, plus the original tests R1–R4, C6c, C8c, D6 and the Layer A warning-uniqueness rows, which were NOT loosened).

| # | defect (first run) | fix verified by |
|---|---|---|
| 1 | reads mutated stage numbers (`AxialStage.getRelativeToStage()` is `--stageNumber`): lost staging (675 → 554.5 m, 2 → 1 branch), corrupted saved files | E1 (4 staged examples: apogee/branches == reference after 5+ reads, saved `<stage number>` and `<separationconfiguration>` identical to the original, re-open+simulate == reference), R1–R4 |
| 2 | bare `Infinity`/`NaN` on the wire hung the client | E2 (14 queries × up to 500 motors, raw stdout tap: 0 unparsable lines; plugged delays are `null`; `call('engine.info')` as first call works), D6 |
| 3 | duplicated `warnings[]` | Layer A rows "warnings not duplicated" (42 rows, all pass) |
| 4 | `randomSeed` did not reproduce turbulent wind | E5 (4 examples, stored σ = 0.2 m/s wind: same seed twice → bit-identical series; seed 4242 and 4243 each equal the independent oracle `ref.SeededRunner` over every series sample; different seeds differ), C6a–d |
| 5 | non-atomic add/setProperties | E4, C8c (codes -32602; component count and every property unchanged; sim.setOptions unchanged) |
| 6 | NaN/∞ reported as 0 | E3 (NaN positions of reference == null positions of engine, 0 zero-placeholders), Layer A (reference NaN ⇔ engine null in every series), D3 |
| 7 | wind getters switched the wind model | E9 |
| 8 | null enums omitted / properties not writable | C9 (every property has a `value` key; enum current value is always among its options) and E8 (material), E7 (deployEvent/deployAltitude/deployDelay) |

**Semantics worth knowing (not defects, documented by tests):**
- Because equal values are skipped, `component.setProperties {outerRadius: <current automatic value>}` no longer pins an automatic dimension; a client that wants to freeze it must send `outerRadiusAutomatic:false` (E4 "explicit pin"). Layer C8 builds its kitchen-sink rocket that way. C9b is now strict: writing all current values back must flip nothing (9924 values, 0 flips).
- OpenRocket core itself (reproduced without the bridge by `ref.AutoProbe`): when the next body tube has an AUTOMATIC radius, `NoseCone.setAftRadiusAutomatic(true)` makes `getAftRadius()` return -1 and OVERWRITES the stored aft radius (`Transition.getAftRadius()` assigns `aftRadius = getAutoAftRadius()`); switching automatic off again leaves -1. So "revert of aftRadiusAutomatic" cannot restore 0.025 — clients must undo with a full snapshot.
- Same-component couplings (axialMethod ⇄ axialOffset, thickness ⇄ innerRadius, material → cD of a streamer with automatic CD, …) are listed in the C8 coupling table; no write ever changes a settable property of another component except through an automatic dimension.

## 8. Not verified / limits

- **Turbulent runs with the as-stored wind cannot be compared bit-for-bit with the reference unless both sides use the same seeding**: Layer A compares calm runs (turbulence 0, `randomSeed` 12345); Layer B compares statistically (engine ensemble of 6, reference ensemble of 8, 4 standard errors + 0.05 %); Layer E5 compares seeded turbulent runs bit-for-bit but only for sim 0 of four examples, using a seeding the oracle implements itself (`new PinkNoiseWindModel(seed)` swapped into `SimulationOptions`), so it proves the engine's reseeding is equivalent to that construction, not that it matches any OpenRocket-GUI behaviour (the GUI has no seed).
- The calm (σ=0) re-run of `Pods--powered with recovery deployment` sim 0 tumbles and gives a different apogee from the stored data; that flight is chaotic and seed-sensitive. Its as-stored ensemble matches the stored data (Layer B) and engine == reference bit-for-bit in Layer A, so this is a property of OpenRocket, not of the bridge.
- Physics correctness of OpenRocket itself (e.g. against flight logs) is out of scope: the claim verified is "engine numbers == unmodified OpenRocket 24.12 numbers" (D0: all 927 core classes byte-identical) plus analytical sanity of Barrowman / thrust / energy results.
- **OpenRocket core is not bit-reproducible across call histories.** The same programmatic rocket, zero wind and same seed gave apogee 436.03563574 / 436.03563574 / 436.03563564 / 436.03563570 m on four consecutive runs in one process (3e-9 relative); a drag-free F52 coast showed 0.14 % apogee differences between two npm runs; the core's second stability computation of a configuration can differ from the first (Dual parachute `[H669N-P]` launchCgX 0.96292 vs 0.96208, reproduced in Java with `ref.StateProbe`, no bridge involved). Layer A therefore replays the reference harness's exact call order; Layer C analytic tolerances absorb it with the observed spread stated (C4a energy / apogee 3e-3).
- Simulation extensions and scripting examples run identically in engine and reference (including failures, if any); their script content was not independently audited.
- Optional cross-check against the third-party "OpenRocket by RunTools" MCP service was NOT performed (unverified provenance, not used for any pass/fail).
- Not covered: multilevel wind model, other file formats (.rkt, .eng import), the UI/MCP layers (`app/`, `mcp/`).
- E7 checks physics direction/consistency (deployment altitude/time at the event, impact velocity vs canopy area), not absolute descent rates against an independent oracle; E8 checks mass against the density table of the OpenRocket source.

