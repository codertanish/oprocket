# Visualizer (Simulate → Visualizer)

A 3D replay of a simulated flight: the rocket flies along the trajectory OpenRocket computed, with the attitude OpenRocket
computed. Nothing is re-simulated in the UI; the tab only draws the flight data the engine already returns
(`sim.results` with `variables`/`maxPoints`, see [PROTOCOL.md](PROTOCOL.md)). No engine change was needed.

Code: `app/src/renderer/src/lib/flightPath.ts` (pure maths, unit-tested), `lib/flightScene.ts` (three.js),
`components/Visualizer.tsx` (UI), `lib/rocketMeshes.ts` (geometry shared with the Design-tab 3D view),
`styles/visualizer.css`. Tests: `app/e2e/flightpath.spec.ts` (no Electron) and `app/e2e/visualizer.spec.ts` (Electron).

## Which OpenRocket channels drive what

| what | flight-data variable (engine key) | OpenRocket source |
|---|---|---|
| position east / north / up of the pad | `position_east_of_launch`, `position_north_of_launch`, `altitude` | `SimulationStatus.storeData`: `rocketPosition.x / .y / .z` |
| direction of the nose | `vertical_orientation_zenith` (θ), `lateral_orientation_azimuth` (φ) | `storeData`: `c = orientationQuaternion.rotateZ()`, `θ = atan2(c.z, hypot(c.x, c.y))`, `φ = atan2(c.x, c.y) mod 2π` |
| roll about the rocket axis | `roll_rate` (integrated) | `AbstractSimulationStepper.calculateFlightConditions`: body-z component of the rotation velocity |
| point of the rocket that sits on the path | `cg_location` | position integrates the centre of gravity |
| readout | `total_velocity`, `vertical_velocity`, `total_acceleration`, `mach_number`, `angle_of_attack`, `pitch_rate`, `yaw_rate`, `thrust`, `drag_force`, `stability_margin_calibers`, `mass`, `lateral_distance`, `wind_velocity` | |
| wind arrow, flame | `wind_direction`, `wind_velocity`, `thrust` | |
| timeline markers, stage separation | the branch event lists (`IGNITION`, `LIFTOFF`, `LAUNCHROD`, `BURNOUT`, `EJECTION_CHARGE`, `STAGE_SEPARATION`, `APOGEE`, `RECOVERY_DEVICE_DEPLOYMENT`, `TUMBLE`, `GROUND_HIT`) | |

## Conventions (verified)

* OpenRocket's world frame is **x = East, y = North, z = Up**. The view uses three.js axes `(East, Up, −North)`, a proper rotation, so
  handedness and rotation senses are unchanged.
* **`vertical_orientation_zenith` is the elevation of the rocket axis above the horizon, not the angle from vertical.** It is 90° when the
  rocket points straight up (`SimulationStatus.storeData` takes `atan2(z, hypot(x, y))`; a real flight with a vertical rod and no wind
  reports 90° the whole way to apogee). "Tilt from vertical" is therefore `90° − zenith`. The readout shows both (the second marked as derived).
  The simulation glossary used to say "0° = straight up"; that text was wrong and was corrected.
* `lateral_orientation_azimuth` is a compass bearing, 0 = North, 90° = East. At θ = 90° it is meaningless (noise); the axis vector
  `(cosθ·sinφ, cosθ·cosφ, sinθ)` does not care.
* `wind_direction` is the bearing the wind comes **from**: 90° blows towards the west. The wind arrow points where the wind goes.
* OpenRocket does not store the roll angle. The attitude is rebuilt as a parallel-transported frame (shortest rotation between consecutive
  nose directions, which has no component about the axis) plus the trapezoid-integrated `roll_rate`. Because OpenRocket's roll rate is the
  body-z angular velocity, this is exact up to the sample spacing. The starting roll is arbitrary (OpenRocket picks it from the wind; it is
  not in the data).
* The drawn rocket has its nose at x = 0 and the tail at +x, so mesh `−x` is mapped onto the nose direction.

Checks (all in `e2e/flightpath.spec.ts`): θ/φ → vector for the cardinal cases and random vectors against OpenRocket's own formulas;
the rotated nose equals the axis at every sample; constant roll rate rotates a fin direction by exactly `ω·t` right-handed; an axis
tracing a cone leaves the geometric phase `2π(1 − cos α)`; and two real OpenRocket flights: vertical rod without wind stays within
0.002° of vertical to apogee with no sideways drift, and a 6 m/s wind from the north tilts the nose north (into the wind), the rocket is
blown south, and `wind_direction` reports 0° (from the north).

## Stages

Each branch (`sim.results.branches`) is one flight path: branch 0 is the top stage, every stage separation adds a branch for the stage that
fell away (branch name = the stage's name, born at the `STAGE_SEPARATION` event whose `source` is that name; its data before that is a copy
of its parent's). The drawing is split by stage (`collectStages` walks the design tree: axial stages are the rocket's children, parallel
stages hang off components) and each stage is drawn by the branch that owns it at that moment (`stageOwners`). At a separation the CG
(`cg_location`) jumps to that of the remaining stage; the jump is removed (`continuousAnchor`) so no stage snaps sideways, and only the real
CG movement after it is kept. The Stage selector chooses which stage the chase camera follows and the readout reports.

## Attitude after recovery deployment / tumbling (derived, not OpenRocket data)

What OpenRocket does (`BasicEventSimulationEngine`, `BasicLandingStepper`, `BasicTumbleStepper`, both `AbstractEulerStepper`): at the first
`RECOVERY_DEVICE_DEPLOYMENT` the engine switches to the landing stepper, and a `TUMBLE` switches to the tumble stepper. Both treat the
rocket as a **point mass**: position and velocity are integrated against the air (`airSpeed = rocketVelocity + windVelocity`), drag is
`½·ρ·CdA·|v_air|²` opposing it (CdA of the deployed devices, or the broadside planform area when tumbling), plus gravity. The orientation
quaternion is never touched, and `step()` explicitly sets angle of attack, roll rate, pitch rate and yaw rate to NaN. So from the first
sample after the event θ and φ stay frozen at their last value and those four channels are empty. Stages that never deploy and never
tumble keep OpenRocket's attitude to the end. There is no canopy-inflation model: the drag area switches on at the event and the step is
capped at 0.5 s (`RECOVERY_TIME_STEP`).

What OPRocket draws instead (`deriveAttitude` in `flightPath.ts`), from the same channels (position-derived ground velocity and
`wind_velocity` / `wind_direction`), from the first sample whose angle of attack is empty at or after the event:

* **Under a parachute or streamer (`recovery`)**: the canopy drags the rocket along its velocity relative to the air
  `v_rel = v_ground − v_wind`, so the nose follows `v_rel` (plus `RECOVERY_SAG` = 0.5 m/s of downward component so that it hangs straight
  down in still air and nothing is undefined at rest). Drogue then main needs nothing special: the target is continuous.
* **Tumbling without a chute (`tumble`)**: OpenRocket's tumble drag uses the broadside area, so the body lies across `v_rel`: the nose is
  taken perpendicular to `v_rel`, as close as possible to the last real horizontal heading. No end-over-end spin is invented.
* The attitude reaches that target through a critically damped response on the sphere with time constant `DESCENT_TAU` = 1 s (twice
  OpenRocket's recovery step, the shortest response its data can resolve; there is no inflation time in the source). It starts exactly at
  OpenRocket's last attitude **and its last angular rate** (limited to 1.5 rad/s), so there is no snap and no kink. The first derived
  sample *is* OpenRocket's last attitude.
* Roll is held (no spin is invented). On the ground (`GROUND_HIT`) the attitude is held; nothing is invented after landing.
* A stage that tumbles and later gets a chute switches from `tumble` to `recovery` at the deployment event, smoothly.

How it is marked in the UI (the derived part is never presented as OpenRocket output): a note at the top of the readout while the time
is inside the derived part; the readout rows Vertical orientation (zenith), Tilt from vertical and Lateral orientation (azimuth) get a
"derived" tag and a tooltip with the method; the slider has a shaded stretch from the first derived sample to the end of the stage's
data, with a legend under it. Tooltips on the empty rows (angle of attack, roll rate, ...) say that OpenRocket leaves them empty and
OPRocket does not estimate them. The Stage selector switches the note, tags and shading to that stage's own derivation.

Validation (`e2e/flightpath.spec.ts`; numbers from the example designs flown with a 5 m/s wind, 10 % turbulence):

* Unit tests (synthetic flights): continuity at the handoff, direction against the relative wind with and without wind, still-air
  vertical hang, drogue→main, tumble (perpendicular to the relative wind, keeps its heading), tumble→chute, ground hold, no NaN with
  empty wind channels / duplicate times / zero relative speed / a single sample, and a stage that never deploys is left exactly as
  OpenRocket reports it.
* Real flights: derived samples start where OpenRocket's angle of attack goes empty, the first one equals OpenRocket's θ/φ, no step
  between samples above 25°, and the settled descent under a canopy stays within a few degrees of the relative wind (mean 2.0-3.2°).
* Predictor check: the same model run over the coast before deployment, started from OpenRocket's real attitude there and compared with
  OpenRocket's real attitude (the model is only given velocity and wind), beats keeping the attitude frozen in every case; see the test
  output for the exact figures (mean error 4.5-8.6° on the larger rockets, against 6.6-15.9° for a frozen attitude).

## Limitations

* After recovery deployment or tumbling the attitude is not OpenRocket's: it is derived by OPRocket (next section), a model, not a
  simulation result. Angle of attack, roll rate, pitch rate and yaw rate stay empty (OpenRocket leaves them empty; they are not estimated).
* The derived attitude has no ground truth to compare with: it cannot show a rocket swinging under its canopy, a body that tumbles
  end over end, or where the shock cord is attached (the nose is drawn along the relative wind, i.e. pointing down under a canopy).
* The motor flame is a cone on the rocket axis (side boosters / cluster motors are not drawn off-axis).
* A rocket is drawn at its true size; far away it is replaced by a marker dot.
* Series are thinned by the engine to at most 6000 points per branch; between samples position and velocity are linearly interpolated and
  the attitude is slerped.
