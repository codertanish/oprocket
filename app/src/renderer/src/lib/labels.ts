// Humanised labels and grouping rules for the generated inspector.
const LABELS: Record<string, string> = {
  name: 'Name',
  length: 'Length',
  outerRadius: 'Outer radius', innerRadius: 'Inner radius', foreRadius: 'Front radius', aftRadius: 'Rear radius',
  baseRadius: 'Base radius', thickness: 'Wall thickness', shapeType: 'Shape', shapeParameter: 'Shape parameter',
  finCount: 'Number of fins', rootChord: 'Root chord', tipChord: 'Tip chord', sweep: 'Sweep length', sweepAngle: 'Sweep angle',
  height: 'Height', span: 'Span', cantAngle: 'Fin cant', crossSection: 'Fin cross section', filletRadius: 'Fillet radius',
  tabHeight: 'Tab height', tabLength: 'Tab length', tabOffset: 'Tab offset', tabOffsetMethod: 'Tab offset from',
  baseRotation: 'Fin rotation', angleMethod: 'Angle mode',
  axialMethod: 'Position relative to', axialOffset: 'plus', radialPosition: 'Radial distance', radialDirection: 'Radial angle',
  cD: 'Drag coefficient (Cd)', cDAutomatic: 'Auto Cd', lineCount: 'Shroud lines', lineLength: 'Shroud line length', diameter: 'Diameter',
  area: 'Canopy area', cordLength: 'Cord length', massComponentType: 'Type',
  motorMount: 'Motor mount', motorOverhang: 'Motor overhang', motorCount: 'Motors',
  filled: 'Filled (solid)', clipped: 'Clipped', flipped: 'Flipped',
  finish: 'Surface finish', designer: 'Designer', revision: 'Revision', kitName: 'Kit name', designType: 'Design type',
  referenceType: 'Reference diameter', customReferenceLength: 'Custom reference length', perfectFinish: 'Perfect finish',
  shoulderLength: 'Shoulder length', shoulderRadius: 'Shoulder radius', shoulderThickness: 'Shoulder thickness', shoulderCapped: 'Shoulder capped',
  foreShoulderLength: 'Front shoulder length', foreShoulderRadius: 'Front shoulder radius', foreShoulderThickness: 'Front shoulder thickness', foreShoulderCapped: 'Front shoulder capped',
  aftShoulderLength: 'Rear shoulder length', aftShoulderRadius: 'Rear shoulder radius', aftShoulderThickness: 'Rear shoulder thickness', aftShoulderCapped: 'Rear shoulder capped',
  overrideMass: 'Override mass', massOverridden: 'Override mass', overrideCGX: 'Override CG', cGOverridden: 'Override CG', overrideCD: 'Override Cd', cDOverridden: 'Override Cd',
  subcomponentsOverriddenMass: 'Apply mass override to children', subcomponentsOverriddenCG: 'Apply CG override to children', subcomponentsOverriddenCD: 'Apply Cd override to children',
  componentMass: 'Component mass', mass: 'Mass', density: 'Density', planformArea: 'Planform area',
  color: 'Colour', instanceCount: 'Copies', cluster: 'Cluster layout', comment: 'Comment', instanceSeparation: 'Spacing', clusterRotation: 'Cluster rotation', clusterScale: 'Cluster scale',
  stageActive: 'Active', relativeToStage: 'Stage number',
  // simulation options
  launchRodLength: 'Launch rod length', launchRodAngle: 'Rod angle from vertical', launchRodDirection: 'Rod direction', launchIntoWind: 'Launch into the wind',
  windSpeedAverage: 'Average wind speed', windSpeedDeviation: 'Wind gusts (± speed)', windTurbulenceIntensity: 'Turbulence intensity', windDirection: 'Wind direction', windModelType: 'Wind model',
  launchAltitude: 'Launch altitude', launchLatitude: 'Latitude', launchLongitude: 'Longitude', iSAAtmosphere: 'Standard (ISA) atmosphere',
  launchTemperature: 'Temperature', launchPressure: 'Pressure', timeStep: 'Time step', maxSimulationTime: 'Maximum simulation time',
  maximumStepAngle: 'Max. step angle', randomSeed: 'Random seed', geodeticComputation: 'Earth model'
}

const ENUM_LABELS: Record<string, string> = {
  // RocketComponent.Position.Method.Axial.*
  ABSOLUTE: 'Tip of the rocket', AFTER: 'After the sibling component', TOP: 'Top of the parent component', MIDDLE: 'Middle of the parent component', BOTTOM: 'Bottom of the parent component',
  // Shape.*
  CONICAL: 'Conical', OGIVE: 'Ogive', ELLIPSOID: 'Ellipsoid', POWER: 'Power series', PARABOLIC: 'Parabolic series', HAACK: 'Haack series',
  // ExternalComponent.* (surface finish)
  ROUGH: 'Rough', ROUGHUNFINISHED: 'Rough unfinished', UNFINISHED: 'Unfinished', NORMAL: 'Regular paint', SMOOTH: 'Smooth paint', OPTIMUM: 'Optimum paint',
  POLISHED: 'Aircraft sheet-metal', FINISHPOLISHED: 'Finished/polished surface', MIRROR: 'Mirror surface',
  // FinSet.CrossSection.*
  SQUARE: 'Square', ROUNDED: 'Rounded', AIRFOIL: 'Airfoil',
  NOSECONE: 'Nose cone diameter', MAXIMUM: 'Largest diameter', CUSTOM: 'Custom',
  RELATIVE: 'Relative to parent', FIXED: 'Fixed angle', MIRROR_XY: 'Mirror',
  FLAT: 'Flat earth', SPHERICAL: 'Spherical', WGS84: 'WGS84 ellipsoid',
  AVERAGE: 'Average wind', MULTI_LEVEL: 'Multi-level wind',
  MASSCOMPONENT: 'Generic mass', ALTIMETER: 'Altimeter', FLIGHTCOMPUTER: 'Flight computer', DEPLOYMENTCHARGE: 'Deployment charge', TRACKER: 'Tracker', PAYLOAD: 'Payload', RECOVERYHARDWARE: 'Recovery hardware', BATTERY: 'Battery',
  ORIGINAL: 'Original design', COMMERCIAL_KIT: 'Commercial kit', CLONE_KIT: 'Kit clone', UPSCALE_KIT: 'Upscaled kit', DOWNSCALE_KIT: 'Downscaled kit', MODIFIED_KIT: 'Modified kit', KIT_BASH: 'Kit bash'
}

// ---------------------------------------------------------------- OpenRocket's own GUI wording
// The labels below are the exact strings OpenRocket (release-24.12, core l10n/messages.properties) shows in its
// component dialogs, per component type. OpenRocket's dialogs edit DIAMETERS where the model stores radii, so those
// properties are shown (and committed) as diameters, and the duplicate radius getters it never shows are hidden.
const OR_COMMON: Record<string, string> = {
  name: 'Component name', axialMethod: 'Position relative to', axialOffset: 'plus',
  massOverridden: 'Override mass', overrideMass: 'Override mass', cGOverridden: 'Override center of gravity CG', overrideCGX: 'Override center of gravity CG',
  cDOverridden: 'Override coefficient of drag CD', overrideCD: 'Override coefficient of drag CD',
  subcomponentsOverriddenMass: 'Override for all subcomponents', subcomponentsOverriddenCG: 'Override for all subcomponents', subcomponentsOverriddenCD: 'Override for all subcomponents',
  componentMass: 'Component mass', mass: 'Mass', color: 'Component color', comment: 'Comments', finish: 'Finish',
  designer: 'Designer', revision: 'Revision history', designType: 'Design type', kitName: 'Kit name',
  // shoulders (RocketCompCfg: "Aft shoulder" / "Fore shoulder" borders)
  foreShoulderRadius: 'Diameter', foreShoulderLength: 'Length', foreShoulderThickness: 'Thickness', foreShoulderCapped: 'End capped',
  aftShoulderRadius: 'Diameter', aftShoulderLength: 'Length', aftShoulderThickness: 'Thickness', aftShoulderCapped: 'End capped'
}
const TUBE: Record<string, string> = { length: 'Length', outerRadius: 'Outer diameter', innerRadius: 'Inner diameter', thickness: 'Wall thickness', filled: 'Filled' }
const RING: Record<string, string> = { outerRadius: 'Outer diameter', innerRadius: 'Inner diameter', length: 'Thickness' } // OpenRocket's "Thickness" is the axial length
const FINS: Record<string, string> = {
  finCount: 'Number of fins', cantAngle: 'Fin cant', rootChord: 'Root chord', tipChord: 'Tip chord', height: 'Height', sweep: 'Sweep length', sweepAngle: 'Sweep angle',
  crossSection: 'Fin cross section', thickness: 'Thickness', baseRotation: 'Fin rotation', filletRadius: 'Fillet radius',
  tabLength: 'Tab length', tabHeight: 'Tab height', tabOffset: 'Tab position', tabOffsetMethod: 'relative to'
}
const OR_BY_TYPE: Record<string, Record<string, string>> = {
  NoseCone: { shapeType: 'Nose cone shape', shapeParameter: 'Shape parameter', length: 'Length', aftRadius: 'Base diameter', thickness: 'Wall thickness', filled: 'Filled', flipped: 'Flip to tail cone' },
  Transition: { shapeType: 'Transition shape', shapeParameter: 'Shape parameter', length: 'Length', foreRadius: 'Fore diameter', aftRadius: 'Aft diameter', thickness: 'Wall thickness', filled: 'Filled', clipped: 'Clipped' },
  BodyTube: TUBE, InnerTube: TUBE, TubeCoupler: TUBE,
  Sleeve: { length: 'Length', outerRadius: 'Outer diameter', innerRadius: 'Inner diameter', thickness: 'Wall thickness' },
  CenteringRing: RING, EngineBlock: RING,
  Bulkhead: { outerRadius: 'Diameter', length: 'Thickness' },
  TrapezoidFinSet: FINS, EllipticalFinSet: FINS, FreeformFinSet: FINS,
  TubeFinSet: { finCount: 'Number of fins', length: 'Length', outerRadius: 'Outer diameter', innerRadius: 'Inner diameter', thickness: 'Thickness', baseRotation: 'Fin rotation' },
  LaunchLug: { length: 'Length', outerRadius: 'Outer diameter', innerRadius: 'Inner diameter', thickness: 'Thickness' },
  Parachute: { length: 'Packed length', diameter: 'Diameter', area: 'Surface area', cD: 'Drag coefficient CD', lineCount: 'Number of lines', lineLength: 'Line length', packedLength: 'Packed length', packedDiameter: 'Packed diameter' },
  Streamer: { length: 'Packed length', stripLength: 'Strip length', stripWidth: 'Strip width', area: 'Strip area', aspectRatio: 'Aspect ratio', cD: 'Drag coefficient CD', packedLength: 'Packed length', packedDiameter: 'Packed diameter' },
  ShockCord: { length: 'Packed length', cordLength: 'Shock cord length', packedLength: 'Packed length', packedDiameter: 'Packed diameter' },
  MassComponent: { mass: 'Mass', length: 'Length', radius: 'Diameter', massComponentType: 'Mass type', radialPosition: 'Radial distance', radialDirection: 'Radial direction' }
}
/** Properties OpenRocket shows as a diameter although the model stores a radius (value is shown x2 and committed /2). */
const OR_DIAMETERS: Record<string, string[]> = {
  NoseCone: ['aftRadius', 'aftShoulderRadius'], Transition: ['foreRadius', 'aftRadius', 'foreShoulderRadius', 'aftShoulderRadius'],
  BodyTube: ['outerRadius', 'innerRadius'], InnerTube: ['outerRadius', 'innerRadius'], TubeCoupler: ['outerRadius', 'innerRadius'], Sleeve: ['outerRadius', 'innerRadius'],
  CenteringRing: ['outerRadius', 'innerRadius'], EngineBlock: ['outerRadius', 'innerRadius'], Bulkhead: ['outerRadius'], TubeFinSet: ['outerRadius', 'innerRadius'],
  LaunchLug: ['outerRadius', 'innerRadius'], MassComponent: ['radius']
}
/** Getters OpenRocket has but never shows (duplicates of the property that carries its label). */
const OR_HIDDEN: Record<string, string[]> = {
  NoseCone: ['clipped', 'foreRadius', 'baseRadius', 'foreRadiusAutomatic', 'baseRadiusAutomatic', 'shoulderLength', 'shoulderRadius', 'shoulderThickness', 'shoulderCapped', 'foreShoulderLength', 'foreShoulderRadius', 'foreShoulderThickness', 'foreShoulderCapped'],
  CenteringRing: ['thickness'], EngineBlock: ['thickness'], Bulkhead: ['thickness'],
  Transition: ['baseRadius', 'baseRadiusAutomatic', 'shoulderLength', 'shoulderRadius', 'shoulderThickness', 'shoulderCapped']
}

export function labelFor(type: string | undefined, name: string): string {
  return (type && OR_BY_TYPE[type]?.[name]) || OR_COMMON[name] || humanize(name)
}
export function showsDiameter(type: string | undefined, name: string): boolean { return !!type && !!OR_DIAMETERS[type]?.includes(name) }
export function hiddenForType(type: string | undefined, name: string): boolean { return !!type && !!OR_HIDDEN[type]?.includes(name) }

export function humanize(name: string): string {
  if (LABELS[name]) return LABELS[name]
  const s = name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\bC D\b/, 'Cd').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function enumLabel(v: string): string {
  if (ENUM_LABELS[v]) return ENUM_LABELS[v]
  const s = v.replace(/_/g, ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// --------------------------------------------------------------- grouping
export type GroupId = 'shape' | 'position' | 'foreShoulder' | 'aftShoulder' | 'surface' | 'mass' | 'advanced'
export const GROUP_TITLES: Record<GroupId, string> = {
  shape: 'Shape & size', position: 'Position', foreShoulder: 'Fore shoulder', aftShoulder: 'Aft shoulder', surface: 'Finish & material', mass: 'Mass & drag overrides', advanced: 'Advanced'
}

/** Props never worth showing: reflection noise from the OpenRocket getters. */
const HIDDEN = new Set([
  'aerodynamic', 'after', 'axisymmetric', 'bypassComponentChangeEvent', 'debugName', 'displayOrder_back', 'displayOrder_side',
  'longitudinalInertia', 'longitudinalUnitInertia', 'rotationalInertia', 'rotationalUnitInertia', 'sectionMass', 'massive', 'lineStyle',
  'overrideSubcomponentsEnabled', 'presetType', 'radiusMethod', 'radiusOffset', 'axialFront', 'angleOffset', 'stageNumber', 'clippedEnabled',
  'componentPlanformCenter', 'componentVolume', 'fullVolume', 'configurationCount', 'maxRadius', 'maxParentRadius', 'autoRadius', 'motorCountIncludingAssemblyCopies',
  'patternName', 'instanceAngleIncrement', 'tabFrontEdge', 'tabTrailingEdge', 'tabTrivial', 'tabBeyondFin', 'maxTabHeight', 'rootStraight', 'shapeParameterMax', 'shapeParameterMin',
  'visible', 'axialMethodOffsetHidden', 'radialShiftY', 'radialShiftZ', 'clusterSeparation', 'clusterScaleAbsolute', 'stageCount', 'cGOverridden_',
  'massOverridden_', 'bodyRadius', 'componentWetArea', 'componentPlanformArea', 'planformArea', 'motorMount_', 'angleMethod', 'span'
])

const SHAPE_ORDER = [
  'name', 'cluster', 'shapeType', 'shapeParameter', 'length', 'outerRadius', 'foreRadius', 'aftRadius', 'baseRadius', 'diameter', 'innerRadius', 'thickness',
  'finCount', 'rootChord', 'tipChord', 'height', 'sweep', 'sweepAngle', 'crossSection', 'cantAngle', 'filletRadius',
  'area', 'lineCount', 'lineLength', 'cD', 'cordLength', 'massComponentType', 'filled', 'clipped', 'motorMount', 'motorOverhang'
]
const POSITION = new Set(['axialMethod', 'axialOffset', 'radialPosition', 'radialDirection', 'baseRotation', 'angleMethod', 'clusterRotation', 'instanceSeparation', 'tabOffset', 'tabOffsetMethod', 'tabLength', 'tabHeight'])
const SURFACE = new Set(['color', 'finish', 'density', 'perfectFinish', 'flipped'])
const MASS = new Set(['mass', 'componentMass', 'massOverridden', 'overrideMass', 'cGOverridden', 'overrideCGX', 'cDOverridden', 'overrideCD', 'subcomponentsOverriddenMass', 'subcomponentsOverriddenCG', 'subcomponentsOverriddenCD'])

export function isHidden(name: string, readOnly: boolean): boolean {
  if (HIDDEN.has(name)) return true
  if (readOnly) return !MASS.has(name)
  return false
}

export function groupOf(name: string): GroupId {
  if (/^foreShoulder/.test(name)) return 'foreShoulder'
  if (/^(aftShoulder|shoulder)/.test(name)) return 'aftShoulder'
  if (POSITION.has(name)) return 'position'
  if (MASS.has(name)) return 'mass'
  if (SURFACE.has(name)) return 'surface'
  if (SHAPE_ORDER.includes(name) || /Radius|houlder|Length|Thickness|Count|Chord/.test(name)) return /houlder/.test(name) ? 'advanced' : 'shape'
  return 'advanced'
}

export function orderIndex(name: string): number {
  const i = SHAPE_ORDER.indexOf(name)
  return i < 0 ? 999 : i
}
