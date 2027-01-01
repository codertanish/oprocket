# Visualizer (Simulate → Visualizer)

A 3D replay of a simulated flight: the rocket flies along the trajectory OpenRocket computed, with the attitude OpenRocket
computed (after a recovery device deploys, OpenRocket stops computing the attitude and OPRocket simulates it; see below). Nothing is re-simulated in the UI; the tab only draws the flight data the engine already returns
(`sim.results` with `variables`/`maxPoints`, see [PROTOCOL.md](PROTOCOL.md)). No engine change was needed.

Code: `app/src/renderer/src/lib/flightPath.ts` (pure maths, unit-tested), `lib/flightScene.ts` (three.js),
`components/Visualizer.tsx` (UI), `lib/rocketMeshes.ts` (geometry shared with the Design-tab 3D view),
`styles/visualizer.css`. Attitude physics: `lib/descentPhysics.ts`, `lib/recoveryDesign.ts`, `lib/mathx.ts`.
Tests: `app/e2e/descent.spec.ts` and `app/e2e/flightpath.spec.ts` (no Electron) and `app/e2e/visualizer.spec.ts` (Electron).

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

## Attitude after recovery deployment / tumbling (simulated by OPRocket, not OpenRocket data)

What OpenRocket does (`BasicEventSimulationEngine`, `BasicLandingStepper`, `BasicTumbleStepper`, both `AbstractEulerStepper`): at the first
`RECOVERY_DEVICE_DEPLOYMENT` the engine switches to the landing stepper, and a `TUMBLE` switches to the tumble stepper. Both treat the
rocket as a **point mass**: position and velocity are integrated against the air (`airSpeed = rocketVelocity + windVelocity`), drag is
`½·ρ·CdA·|v_air|²` opposing it (CdA of the deployed devices, or the broadside planform area when tumbling), plus gravity. The orientation
quaternion is never touched, and `step()` explicitly sets angle of attack, roll rate, pitch rate and yaw rate to NaN. So from the first
sample after the event θ and φ stay frozen at their last value and those four channels are empty (the centre of pressure becomes 0 and
the normal-force coefficients empty as well; mass, inertias, CG, air density, the chute drag force and the wind stay valid). OpenRocket
knows nothing about where a recovery device is attached to the rocket. Stages that never deploy and never tumble keep OpenRocket's
attitude to the end.

What OPRocket does from the first sample whose angle of attack is empty (at or after the event) to the ground: it integrates the rotation
of the rocket as a **rigid body** (`lib/descentPhysics.ts`, quaternion state, RK4 with a fixed step of 0.01 s, output every 0.02 s,
deterministic, computed once per flight branch when the simulation is loaded; nothing is integrated per frame). It is started from
OpenRocket's own last attitude and angular rate. **Position and velocity stay OpenRocket's**; everything before the handoff sample is
OpenRocket's, untouched. The result is the attitude (drawn), the angle of attack, and the roll / pitch / yaw rates.

### Where the rocket hangs: the attachment (`lib/recoveryDesign.ts`)

The design tree is read for every deployed device (matched to the deployment event by its name and the stage its branch carries):

* A device mounted in the **nose cone** pulls on the base of the cone (the airframe hangs from the cone): anchor "nose cone".
* Otherwise the **shock cord** sibling closest to the device, at its mid-point (a body tube can hold several systems): anchor "shock cord".
* No cord: the device's own mid-point (anchor "device"), with a 0.5 m cord assumed.
* The distance from the CG along the axis, `z = x_CG − x_attach` (positive toward the nose; the CG and all x are from the nose tip, the CG
  from OpenRocket's `cg_location` at the handoff) classifies it: **forward** (`z` > 6 % of the airframe length: the nose hangs up toward the
  canopy, the tail below), **aft** (`z` < −6 %: the nose hangs down) or **mid** (close to the CG: no pendulum torque, the aerodynamics
  and the swing settle it, usually a horizontal-ish swing or nose-first).
* The free length to the canopy is the cord length plus the shroud-line length; the cord's material picks the stiffness class
  (elastic, nylon, stiff such as Kevlar) used for the spring-damper of the cord (12 / 25 / 40 rad/s, damping ratio 0.3 / 0.2 / 0.1).
  Streamers are attached the same way; only their small drag area (and so the smaller chute force in the model) differs.
* Drogue then main: each device is a tether from its own deployment time on; the chute force is shared between the active tethers in
  proportion to their drag areas (Cd·A), so the attitude follows the big canopy once it is out. A device the design does not list (or
  whose name does not match) is attached forward at 0.25 of the airframe length with a 0.5 m cord; the note says "default".
* Several stages: each branch uses the airframe extent and devices of the stages it carries at that time (`stageOwners`), so a booster
  and a sustainer have their own attachments.

### The model

Everything is in the frame that follows OpenRocket's CG path. OpenRocket moves the CG with `a_OR = (F_chute + m·g)/m`, so in that frame
gravity looks like `g_eff = g − a_OR = −F_chute/m = (D/m)·v̂_rel` with `D` = OpenRocket's `drag_force` and `v_rel` = ground velocity minus
wind (both straight from the data). "Down" is where the canopy pulls against; a hanging rocket is a pendulum in `g_eff` (at steady descent
`g_eff` = `g`). The body carries `mass` and the transverse / axial inertias (`longitudinal_moment_of_inertia`,
`rotational_moment_of_inertia`) from OpenRocket's last real sample. State: quaternion (body → world, body z = nose), angular velocity in the
body frame, and the offset and velocity of the CG relative to its equilibrium under the canopy (the rocket can sway). Euler's equations for
`Ixx = Iyy` give the rotation; roll about the axis is free (angular momentum about the axis is conserved) except for a small roll
damping with a time constant of 20 s (assumed).

Forces on the body:

* **Canopy tension(s)**: a spring-damper string of natural length (cord + lines) from the canopy point (`length + |z|` against `g_eff`) to the
  attachment point on the body axis. The tension acts at the attachment point, which is what gives the pendulum torque (`m·g·z·sin δ`).
  The stretch is millimetres. The canopy point fades in while `|g_eff| < 2 m/s²` (the canopy is not pulling yet).
* **Aerodynamic normal force** at the centre of pressure (the last real `cp_location`), `q·A_ref·CN(α)` with `CN = min(CNα·sin α, CN_max)`.
  `CNα` is the median of `CN/sin α` over OpenRocket's last real small-angle samples (`normal_force_coefficient`), `CN_max` the median `CN`
  at large angles (the force stops growing when the flow separates). Evaluated at the air velocity of its own point (CG velocity plus
  `ω × r`), which also gives the aerodynamic angular damping.
* **Cross-flow drag** of the body: 8 strips along the airframe extent from the design, planform area = reference diameter × length, `Cd`
  = 1.2, on the velocity normal to the axis at each strip (this is the large-angle drag and the bulk of the rotational damping of a body
  hanging broadside).
* **Axial drag** along the axis through the CG (`axial_drag_coefficient`, no torque).
* **Swing damping**: an assumed fraction (ζ = 0.1 of critical) for the pendulum of cord and canopy losses, on the rotation and on the
  sway of the CG relative to the canopy (OpenRocket's canopy is a point mass; the canopy's real damping is not in its data).
* **Tumbling** (no chute): same body, no tether, so it is a free rigid body in the relative wind. A stable rocket weathercocks nose first
  along the motion, an unstable one settles tail first.

Initial state: the attitude is OpenRocket's (`vertical_orientation_zenith`, `lateral_orientation_azimuth`, and the roll of the drawn
quaternion at the handoff sample); the transverse angular rate is the finite difference of OpenRocket's own attitude over the last
≥ 0.15 s before the handoff, the roll rate is OpenRocket's last `roll_rate`. The rate is limited to 20 rad/s (a stage that starts
flipping right after separation can have OpenRocket's own rates above 50 rad/s; the step size would not resolve that).

Output: attitude quaternion, and for the readouts `vertical_orientation_zenith`, `lateral_orientation_azimuth`, `angle_of_attack` (angle
between the nose and the air velocity relative to the CG), `roll_rate`, `pitch_rate` (about the normal of the plane of attack, positive
when the angle of attack grows) and `yaw_rate` (about the perpendicular in that plane). On the ground (`GROUND_HIT`) the attitude is held.

### How it is marked in the UI

The derived part is never presented as OpenRocket output: a note at the top of the readout while the time is inside it, including the
detected attachment (e.g. "Parachute attached forward (shock cord)"); the readout rows Vertical orientation (zenith), Tilt from vertical,
Lateral orientation (azimuth), Angle of attack, Roll rate, Pitch rate and Yaw rate get a "derived" tag and a tooltip with the method and
every assumed attachment (device, side of the CG, distance from the CG, mounted in what, cord length and material); the slider has a
shaded stretch from the first derived sample to the end of the stage's data, with a legend under it. The Stage selector switches the note,
tags and shading to that stage's own derivation.

### Approximations (what this is not)

* OpenRocket has no attachment model; the attachment is inferred from where the design puts the device, the nose cone and the shock cord.
  A cord routed differently from its position in the design tree is not known.
* The canopy is a point that follows OpenRocket's path and is placed by the direction of the chute force; the canopy's own dynamics
  (inflation, oscillation, angle of the canopy to the wind) are not modelled, only a fixed damping ratio of the swing (0.1, assumed) and
  cord stiffness classes (assumed by material). The sway of the CG relative to the canopy is simulated but not drawn (the drawn position
  is OpenRocket's CG).
* Aerodynamics of the body: one centre of pressure and one CNα for every angle (frozen from the last real samples, CP fades to "no value"
  after deployment in OpenRocket), one cross-flow coefficient (1.2) on a planform of diameter × length, fins are only in the CP/CNα and not
  drawn as separate drag; no Reynolds or Mach dependence; a body drag that OpenRocket's point-mass path does not contain is added on top,
  so a heavy, long body on a tiny canopy at high speed can hang far from vertical (that is the model, and is how a body with a lot of
  broadside drag compared with its weight behaves).
* Mass properties (inertias, CG) are those of the handoff sample (OpenRocket keeps them constant after burnout anyway).
* The initial angular rate comes from a finite difference of OpenRocket's attitude; the rate OpenRocket itself reports for the same
  sample agrees with it (see below).
* There is no wind model of its own: wind and air density are OpenRocket's.

### Validation

Pure-physics unit tests (`e2e/descent.spec.ts`, no Electron, no engine) against analytic cases:

* Pendulum period (attachment 0.3 m ahead of the CG, 1 mm tether, m = 1 kg, I = 0.05 kg·m²): ω = 4.5766 rad/s against
  `sqrt(m g z/(I + m z²))` = 4.5849 (−0.18 %).
* Double pendulum (0.5 m string + rigid body): the two coupled modes at 3.3548 and 10.1240 rad/s against 3.3560 and 10.1259 from
  `det(K − ω²M) = 0` (−0.04 %, −0.02 %).
* Damped swing (ζ = 0.08 of the mode): log decrement 0.5022 against 0.5043 (−0.4 %), damped period 1.661 against 1.677 s.
* Energy, damping and aerodynamics off, 0.5 rad swing over 20 s: drift 8.6e-6 J of 0.24 J exchanged (0.0036 %).
* Angular momentum about the axis conserved while swinging (drift 6e-17 of 6e-3 kg·m²/s); torque-free rigid body over 200 s: world angular
  momentum and energy conserved to 1.7e-6 relative, quaternion norm 3e-16 from 1, axial rate unchanged.
* Equilibrium by attachment, still air and a 3 m/s relative crosswind: forward attachment → nose against the relative wind (angle of attack
  180°, within 0.01° of the line to the canopy); aft attachment → nose along it; attachment at the CG with the CP aft → nose along the
  motion (weathercocking); CP ahead of the CG with no tether → settles tail first (AoA 180°).
* Step size 0.001 … 0.02 s: the nose after 10 s differs by under 0.001°.

Track-level tests and real flights (`e2e/flightpath.spec.ts`; the example designs flown through the engine, 5 m/s wind with 10 %
turbulence unless noted):

* Handoff: the first derived record is OpenRocket's last attitude (to 1e-9); the derived start rate equals the finite difference of
  OpenRocket's attitude and agrees with OpenRocket's own pitch/yaw rates one sample before (Dual parachute 0.2232 against 0.2238 rad/s,
  Two stage sustainer 0.5315 / 0.5338, booster 0.2829 / 0.2709, Parallel booster 0.4624 / 0.4260, simple rocket 1.3713 / 1.4585); the
  nose turns under 1.4° in the first 0.02 s.
* Attachments on real flights (A simple model rocket, 5 m/s wind / no wind): as designed (cord in the tube, forward), parachute and cord moved
  into the nose cone (forward, anchor "nose cone"), and moved to the aft end of the tube (aft). Settled hang direction against / along the
  relative wind: forward 0.3° mean / 3° max (no wind) and 5.3-5.5° / 14-16° (wind), aft 0.8° / 7° and 5.3° / 15°; the tests require the angle
  of attack at the end to be above 165° (no wind) / 140° (wind) for forward attachments and below 15° / 40° for aft. A streamer instead of the parachute is derived too (it hangs near broadside, as its small drag area lets the body's own
  aerodynamics compete with the pull). Booster sets that tumble and stages with a drogue then main each get their own attachments
  (Two stage: drogue aft, main forward).
* Predictor check: the same model run as a free rocket over the coast before deployment (started 1 s after burnout from OpenRocket's real
  attitude; it is only given velocity and wind) against OpenRocket's real attitude, excluding the last second before the deployment where
  the air speed is near zero and OpenRocket's nose flips: mean error 0.75-1.55° (max 2.1-9.6°) over six stages, against 6.8-31° mean for
  a frozen attitude.

## Limitations

* After recovery deployment or tumbling the attitude, angle of attack and the three rates are not OpenRocket's (it leaves them empty): they
  come from OPRocket's own rigid-body model (previous section), marked as derived. The path and velocity are OpenRocket's.
* That model has no ground truth to compare with: the attachment is inferred from the design, the canopy is a point with an assumed
  swing damping, the sway of the CG under the canopy is not drawn, and the body aerodynamics is a single-CP / cross-flow approximation.
* The motor flame is a cone on the rocket axis (side boosters / cluster motors are not drawn off-axis).
* A rocket is drawn at its true size; far away it is replaced by a marker dot.
* Series are thinned by the engine to at most 6000 points per branch; between samples position and velocity are linearly interpolated and
  the attitude is slerped.
