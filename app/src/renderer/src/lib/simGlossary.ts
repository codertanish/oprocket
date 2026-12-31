// Plain-language definitions for the Simulate tab: result metrics, flight events, plotted variables and launch conditions.
// Pure data (no React) so any view can reuse it. Used as `data-tip` / `data-tip-title` ("\n" = line break).

export interface Gloss { /** short heading shown in the tooltip */ title: string; /** explanation (what it is, how OpenRocket gets it) */ tip: string }

/** Guideline thresholds (SI, m/s) used for the colour cues. */
export const LANDING_GOOD = 5
export const LANDING_WARN = 7.5
export const ROD_EXIT_MIN = 15

export type Tone = 'good' | 'warn' | 'bad'
export const landingTone = (v: number): Tone | undefined => (!Number.isFinite(v) ? undefined : v < LANDING_GOOD ? 'good' : v <= LANDING_WARN ? 'warn' : 'bad')
export const rodExitTone = (v: number): Tone | undefined => (!Number.isFinite(v) ? undefined : v >= ROD_EXIT_MIN ? 'good' : v >= 10 ? 'warn' : 'bad')
export const stabilityTone = (cal: number): Tone | undefined => (!Number.isFinite(cal) ? undefined : cal >= 2 ? 'good' : cal >= 1 ? 'warn' : 'bad')

// ------------------------------------------------------------------ results / metrics
export const METRIC: Record<string, Gloss> = {
  apogee: {
    title: 'Apogee (maximum altitude)',
    tip: 'The highest point of the flight, measured above the launch site (AGL, above ground level).\nOpenRocket takes the maximum of the simulated altitude over the whole flight. Add the launch-site elevation to get altitude above sea level.'
  },
  timeToApogee: { title: 'Time to apogee', tip: 'Time from ignition/launch until the rocket reaches its highest point.' },
  maxVelocity: { title: 'Maximum velocity', tip: 'The fastest total speed reached (vertical and sideways combined), taken from the simulation steps. It usually happens around motor burnout.' },
  maxAcceleration: { title: 'Maximum acceleration', tip: 'The largest acceleration in the flight (total, including thrust and drag). 1 g = 9.81 m/s². It normally peaks just after the motor reaches full thrust.' },
  maxMach: { title: 'Maximum Mach number', tip: 'Peak speed divided by the local speed of sound (which depends on air temperature). Mach 1 is the speed of sound; drag rises steeply near Mach 1.' },
  flightTime: { title: 'Flight time', tip: 'Total time from launch until the rocket touches the ground.' },
  rodExit: {
    title: 'Launch rod exit velocity',
    tip: 'Also called velocity at launch-rod clearance: the speed when the rocket’s launch lug / rail button leaves the end of the launch rod, i.e. when it stops being guided.\nUnguided flight depends on this speed, so too slow means a weathercocking or unstable start. Common safety guidance: at least ~15 m/s (≈ 50 ft/s), or about 5× the wind speed. A longer rod gives more guided time and a higher exit velocity.'
  },
  stabilityRod: {
    title: 'Stability margin at rod exit',
    tip: 'Stability margin in calibers when the rocket leaves the launch rod, at the simulated Mach number and angle of attack.\nMargin = (CP − CG) ÷ reference diameter, with the centre of pressure (CP) from the Barrowman method. Rule of thumb: 1 to 2 calibers or more is stable; under 1 is risky.'
  },
  stabilityLaunch: {
    title: 'Stability margin at launch',
    tip: 'Stability margin in calibers at lift-off (first moment the rocket moves). Same calculation as at rod exit: (CP − CG) ÷ reference diameter. With full motors the CG sits furthest back, so this is usually the smallest margin of the flight.'
  },
  thrustToWeight: { title: 'Thrust-to-weight ratio', tip: 'Motor thrust divided by the rocket’s weight at lift-off. Above ~5:1 gives a safe, brisk lift-off; under ~3:1 leaves the rocket slow off the rod.' },
  burnout: { title: 'Motor burnout', tip: 'When the first motor stops producing thrust (its burn time).' },
  deploymentVelocity: {
    title: 'Deployment velocity',
    tip: 'Speed of the rocket when the (last) recovery device deployed (parachute or streamer). High values stress the recovery system and shock cord. Best deployment is near apogee, where speed is lowest.'
  },
  optimumDelay: {
    title: 'Optimum ejection delay',
    tip: 'The motor delay time (seconds from burnout to ejection charge) that would deploy the recovery system right at apogee. Pick the nearest available motor delay, slightly shorter rather than longer.'
  },
  impact: {
    title: 'Landing (impact) velocity',
    tip: 'Total speed at the moment the rocket hits the ground (OpenRocket “ground hit velocity”).\nTypical safe-landing guidance: under ~5 m/s (≈ 16 ft/s) is gentle; 5–7.5 m/s is acceptable for sturdy rockets; above ~7.5 m/s (≈ 25 ft/s) risks damage or injury. Green < 5 · amber 5–7.5 · red > 7.5 m/s.'
  },
  descent: {
    title: 'Descent rate (derived, approx.)',
    tip: 'Median vertical speed over the last 5 s before ground hit, computed from the plotted data (not an OpenRocket output). It is the steady fall rate under the recovery device; impact velocity can differ slightly because it includes sideways speed.'
  },
  drift: { title: 'Landing distance from pad', tip: 'Horizontal distance between the launch pad and the landing spot (lateral distance at ground hit). Wind and weathercocking push this up.' }
}

// ------------------------------------------------------------------ flight events
export const EVENT: Record<string, { label: string; short: string } & Gloss> = {
  LAUNCH: { label: 'Launch', short: 'Launch', title: 'Launch', tip: 'Simulation start: the rocket sits on the pad.' },
  IGNITION: { label: 'Motor ignition', short: 'Ignition', title: 'Motor ignition', tip: 'A motor lights. Upper-stage and air-start motors ignite later.' },
  LIFTOFF: { label: 'Lift-off', short: 'Lift-off', title: 'Lift-off', tip: 'Thrust has overcome the rocket’s weight and it starts to move up the rod.' },
  LAUNCHROD: { label: 'Launch rod clearance', short: 'Rod clear', title: 'Launch rod clearance', tip: 'The launch lug / rail button leaves the end of the launch rod. From here the rocket is unguided; its speed now is the launch rod exit velocity.' },
  BURNOUT: { label: 'Motor burnout', short: 'Burnout', title: 'Motor burnout', tip: 'A motor has used up its propellant. The rocket coasts (decelerates) until the next stage or apogee.' },
  EJECTION_CHARGE: { label: 'Ejection charge', short: 'Ejection', title: 'Ejection charge', tip: 'The motor’s ejection charge fires after its delay, pushing out the recovery system or separating a stage.' },
  STAGE_SEPARATION: { label: 'Stage separation', short: 'Separation', title: 'Stage separation', tip: 'A stage splits from the rest of the rocket. Each separated stage becomes its own flight branch.' },
  APOGEE: { label: 'Apogee', short: 'Apogee', title: 'Apogee', tip: 'The highest point of the flight (vertical velocity passes through zero).' },
  RECOVERY_DEVICE_DEPLOYMENT: { label: 'Recovery device deployment', short: 'Recovery', title: 'Recovery device deployment', tip: 'A parachute or streamer is released (at ejection, at an altitude or after a delay, depending on its settings).' },
  GROUND_HIT: { label: 'Ground hit', short: 'Landing', title: 'Ground hit', tip: 'The rocket touches the ground. The speed here is the landing (impact) velocity.' },
  TUMBLE: { label: 'Tumble', short: 'Tumble', title: 'Tumble', tip: 'The rocket has become unstable and is tumbling end over end (stability margin negative at low speed).' },
  SIMULATION_END: { label: 'Simulation end', short: 'End', title: 'Simulation end', tip: 'The simulation of this branch finished.' },
  ALTITUDE: { label: 'Altitude event', short: 'Altitude', title: 'Altitude event', tip: 'A deployment altitude was reached.' },
  SIM_WARN: { label: 'Warning', short: 'Warning', title: 'Simulation warning', tip: 'OpenRocket noted a problem at this moment (see the warnings above).' },
  SIM_ABORT: { label: 'Aborted', short: 'Aborted', title: 'Simulation aborted', tip: 'The simulation stopped early.' }
}
export const eventLabel = (type: string, fallback?: string): string => EVENT[type]?.label ?? fallback ?? type
export const eventShort = (type: string, fallback?: string): string => EVENT[type]?.short ?? fallback ?? type
export const eventTip = (type: string): string | undefined => EVENT[type]?.tip

// ------------------------------------------------------------------ plotted variables (engine keys)
export const VARIABLE: Record<string, string> = {
  time: 'Time since launch.',
  altitude: 'Height above the launch site (AGL). Apogee is its maximum.',
  altitude_above_sea_level: 'Height above mean sea level: launch-site altitude plus height above ground.',
  vertical_velocity: 'Speed straight up (positive) or down (negative). Zero at apogee; its steady negative value late in the flight is the descent rate.',
  total_velocity: 'Speed along the flight path (vertical and horizontal combined).',
  vertical_acceleration: 'Rate of change of vertical velocity (negative while slowing down). Peaks during the motor burn.',
  total_acceleration: 'Magnitude of the rocket’s total acceleration.',
  position_east_of_launch: 'Distance east of the launch pad (negative = west).',
  position_north_of_launch: 'Distance north of the launch pad (negative = south).',
  lateral_distance: 'Horizontal (ground) distance from the launch pad.',
  lateral_direction: 'Compass direction from the pad to the rocket.',
  lateral_velocity: 'Horizontal speed (sideways drift speed).',
  lateral_acceleration: 'Horizontal acceleration.',
  latitude: 'Rocket latitude.',
  longitude: 'Rocket longitude.',
  angle_of_attack: 'Angle between the rocket’s axis and the airflow. Large values mean the rocket is yawing into the wind or unstable.',
  roll_rate: 'Spin rate about the rocket’s long axis.',
  pitch_rate: 'Rate of nose up/down rotation.',
  yaw_rate: 'Rate of nose left/right rotation.',
  vertical_orientation_zenith: 'Elevation of the rocket’s axis above the horizon, as OpenRocket reports it: 90° = pointing straight up, 0° = horizontal (the tilt from vertical is 90° minus this).',
  lateral_orientation_azimuth: 'Compass direction the rocket axis tilts toward.',
  mass: 'Total mass of the rocket, including remaining propellant. Drops as the motor burns.',
  motor_mass: 'Mass of the motors (propellant plus casing).',
  longitudinal_moment_of_inertia: 'How hard it is to change the nose-up/down rotation (about a lateral axis).',
  rotational_moment_of_inertia: 'How hard it is to change the roll rate (about the long axis).',
  gravitational_acceleration: 'Local gravity.',
  cp_location: 'Centre of pressure position, measured from the nose tip. OpenRocket computes it with the Barrowman method (aerodynamic force centre). Must stay behind the CG.',
  cg_location: 'Centre of gravity position, measured from the nose tip. It moves forward as the motor burns propellant.',
  stability_margin_calibers: 'Stability margin = (CP − CG) ÷ reference diameter, in body-diameter “calibers”. Computed each step from the Barrowman CP at the current Mach number and angle of attack. About 1 to 2 or more is stable.',
  thrust: 'Motor thrust force (zero when no motor is burning).',
  thrust_to_weight_ratio: 'Thrust divided by the rocket’s current weight (above 1 it can accelerate upward).',
  drag_force: 'Aerodynamic drag force opposing the motion.',
  drag_coefficient: 'Total drag coefficient (Cd) based on the reference area.',
  friction_drag_coefficient: 'Part of the drag coefficient from skin friction.',
  pressure_drag_coefficient: 'Part of the drag coefficient from pressure forces on the nose, fins and transitions.',
  base_drag_coefficient: 'Part of the drag coefficient from the low-pressure wake behind the rocket’s base.',
  axial_drag_coefficient: 'Drag coefficient along the rocket’s axis (includes the angle-of-attack effect).',
  normal_force_coefficient: 'Sideways aerodynamic force coefficient (CN); the slope of CN with angle of attack drives the CP position.',
  pitch_moment_coefficient: 'Pitching moment coefficient about the CG.',
  yaw_moment_coefficient: 'Yawing moment coefficient about the CG.',
  side_force_coefficient: 'Side force coefficient.',
  roll_moment_coefficient: 'Roll moment coefficient.',
  roll_forcing_coefficient: 'Roll forcing coefficient (fin cant and misalignment).',
  roll_damping_coefficient: 'Roll damping coefficient (fins resisting spin).',
  pitch_damping_coefficient: 'Pitch damping coefficient (resists wobble).',
  wind_velocity: 'Wind speed at the rocket’s current altitude.',
  wind_direction: 'Compass direction of the wind.',
  air_temperature: 'Air temperature at the rocket’s altitude (the standard atmosphere cools about 6.5 °C per km).',
  air_pressure: 'Air pressure at the rocket’s altitude.',
  air_density: 'Air density at the rocket’s altitude: lower up high, so less drag.',
  speed_of_sound: 'Speed of sound in the surrounding air (depends on temperature).',
  mach_number: 'Speed divided by the speed of sound. Mach 1 = speed of sound.',
  reynolds_number: 'Ratio of inertial to viscous forces in the airflow; sets how much skin-friction drag there is.',
  reference_length: 'Reference diameter used for stability in calibers (the rocket’s largest body diameter).',
  reference_area: 'Reference area used for aerodynamic coefficients (cross-section of the reference diameter).',
  simulation_time_step: 'Size of the simulation step at this moment.',
  computation_time: 'Real (wall-clock) time the simulator has used so far.',
  coriolis_acceleration: 'Apparent acceleration from Earth’s rotation.'
}
export const varTip = (key: string, fallback?: string): string => VARIABLE[key] ?? fallback ?? 'Simulated flight variable computed by OpenRocket.'

// ------------------------------------------------------------------ launch conditions (engine option names)
export interface OptGloss { label: string; tip: string }
export const OPTION: Record<string, OptGloss> = {
  launchRodLength: { label: 'Length', tip: 'Length of the launch rod or rail. The rocket is guided along it; a longer rod means a faster, straighter exit (launch rod exit velocity).' },
  launchRodAngle: { label: 'Angle', tip: 'Tilt of the rod from straight up. 0° is vertical; tilting a few degrees steers the flight away from spectators.' },
  launchRodDirection: { label: 'Direction', tip: 'Compass bearing the rod tilts toward (0° = north, 90° = east). Ignored when “Launch into wind” is on.' },
  launchIntoWind: { label: 'Always launch directly up-wind or down-wind', tip: 'On: the rod tilts toward the wind direction instead of using the direction above.' },
  windSpeedAverage: { label: 'Average windspeed', tip: 'Average wind speed at the launch site. Strong wind pushes the rocket downwind and makes it weathercock into the wind.' },
  windSpeedDeviation: { label: 'Standard deviation', tip: 'Standard deviation of the wind speed: how much gusts vary around the average.' },
  windTurbulenceIntensity: { label: 'Turbulence intensity', tip: 'Gust variation as a % of the average wind speed.' },
  windDirection: { label: 'Wind direction', tip: 'Compass direction of the wind (0° = north, 90° = east).' },
  launchAltitude: { label: 'Altitude', tip: 'Elevation of the launch site above sea level. Higher sites have thinner air and less drag; results (apogee) are always measured above this.' },
  launchLatitude: { label: 'Latitude', tip: 'Launch-site latitude (used for gravity and Earth rotation).' },
  launchLongitude: { label: 'Longitude', tip: 'Launch-site longitude.' },
  iSAAtmosphere: { label: 'Use International Standard Atmosphere', tip: 'On: air temperature and pressure follow the International Standard Atmosphere for the site elevation. Off: enter your own values.' },
  launchTemperature: { label: 'Temperature', tip: 'Air temperature at the launch site. Hotter air is thinner, so the rocket goes a little higher.' },
  launchPressure: { label: 'Pressure', tip: 'Air pressure at the launch site.' },
  timeStep: { label: 'Time step', tip: 'Time step of the flight simulator. Smaller is more precise but slower; OpenRocket shortens it automatically when needed.' },
  maximumStepAngle: { label: 'Maximum step angle', tip: 'Largest rotation allowed in one step; smaller values are smoother when the rocket turns quickly.' },
  maxSimulationTime: { label: 'Maximum simulation time', tip: 'Safety limit: the simulation stops after this long even if the rocket has not landed.' },
  geodeticComputation: { label: 'Geodetic calculations', tip: 'How the Earth’s shape is treated: flat (simple), spherical or WGS84 ellipsoid.' },
  windModelType: { label: 'Wind model to use', tip: 'Average wind only, or a pink-noise turbulence model around the average.' }
}
export const OPTION_GROUP_TIP: Record<string, string> = {
  'Launch rod': 'The rod or rail that guides the rocket during the first moments.',
  Wind: 'Average speed, gusts and direction of the wind during the flight.',
  'Launch site': 'Where you launch from: elevation and coordinates.',
  'Atmospheric conditions': 'Air temperature and pressure. The standard atmosphere is fine unless you know the local conditions.',
  'Simulator options': 'Solver settings and reproducibility (random seed for wind turbulence).'
}
