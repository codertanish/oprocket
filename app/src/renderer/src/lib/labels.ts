// Humanised labels and grouping rules for the generated inspector.
const LABELS: Record<string, string> = {
  name: 'Name',
  length: 'Length',
  outerRadius: 'Outer radius', innerRadius: 'Inner radius', foreRadius: 'Front radius', aftRadius: 'Rear radius',
  baseRadius: 'Base radius', thickness: 'Wall thickness', shapeType: 'Shape', shapeParameter: 'Shape parameter',
  finCount: 'Number of fins', rootChord: 'Root chord', tipChord: 'Tip chord', sweep: 'Sweep length', sweepAngle: 'Sweep angle',
  height: 'Span', span: 'Span', cantAngle: 'Cant angle', crossSection: 'Cross-section', filletRadius: 'Fillet radius',
  tabHeight: 'Tab height', tabLength: 'Tab length', tabOffset: 'Tab offset', tabOffsetMethod: 'Tab offset from',
  baseRotation: 'Rotation', angleMethod: 'Angle mode',
  axialMethod: 'Position relative to', axialOffset: 'Position offset', radialPosition: 'Radial distance', radialDirection: 'Radial angle',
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
  ABSOLUTE: 'Nose tip (absolute)', AFTER: 'End of previous part', TOP: 'Top of parent', MIDDLE: 'Middle of parent', BOTTOM: 'Bottom of parent',
  CONICAL: 'Conical', OGIVE: 'Ogive', ELLIPSOID: 'Ellipsoid', POWER: 'Power series', PARABOLIC: 'Parabolic', HAACK: 'Haack (LV-Haack)',
  ROUGH: 'Rough', ROUGHUNFINISHED: 'Rough', UNFINISHED: 'Unfinished', NORMAL: 'Regular paint', SMOOTH: 'Smooth paint', OPTIMUM: 'Optimum', POLISHED: 'Polished', FINISHPOLISHED: 'Polished', MIRROR: 'Mirror',
  SQUARE: 'Square', ROUNDED: 'Rounded', AIRFOIL: 'Airfoil',
  NOSECONE: 'Nose cone diameter', MAXIMUM: 'Largest diameter', CUSTOM: 'Custom',
  RELATIVE: 'Relative to parent', FIXED: 'Fixed angle', MIRROR_XY: 'Mirror',
  FLAT: 'Flat earth', SPHERICAL: 'Spherical', WGS84: 'WGS84 ellipsoid',
  AVERAGE: 'Average wind', MULTI_LEVEL: 'Multi-level wind',
  MASSCOMPONENT: 'Generic mass', ALTIMETER: 'Altimeter', FLIGHTCOMPUTER: 'Flight computer', DEPLOYMENTCHARGE: 'Deployment charge', TRACKER: 'Tracker', PAYLOAD: 'Payload', RECOVERYHARDWARE: 'Recovery hardware', BATTERY: 'Battery',
  ORIGINAL: 'Original design', COMMERCIAL_KIT: 'Commercial kit', CLONE_KIT: 'Kit clone', UPSCALE_KIT: 'Upscaled kit', DOWNSCALE_KIT: 'Downscaled kit', MODIFIED_KIT: 'Modified kit', KIT_BASH: 'Kit bash'
}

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
export type GroupId = 'shape' | 'position' | 'surface' | 'mass' | 'advanced'
export const GROUP_TITLES: Record<GroupId, string> = {
  shape: 'Shape & size', position: 'Position', surface: 'Finish & material', mass: 'Mass & drag overrides', advanced: 'Advanced'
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
