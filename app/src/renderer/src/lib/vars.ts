import type { UnitSystem } from './units'

export interface VarConv { unit: string; f: (v: number) => number; dec: number }
const clean = (u: string): string => u.replace(/[\u200b\s]/g, '')

/** Display conversion for a flight-data variable given the engine's SI unit string. */
export function convVar(unitRaw: string, sys: UnitSystem): VarConv {
  const u = clean(unitRaw)
  const m = sys === 'metric'
  switch (u) {
    case 'm': return m ? { unit: 'm', f: (v) => v, dec: 1 } : { unit: 'ft', f: (v) => v * 3.280839895, dec: 1 }
    case 'm/s': return m ? { unit: 'm/s', f: (v) => v, dec: 1 } : { unit: 'ft/s', f: (v) => v * 3.280839895, dec: 1 }
    case 'm/s²': return m ? { unit: 'm/s²', f: (v) => v, dec: 1 } : { unit: 'ft/s²', f: (v) => v * 3.280839895, dec: 1 }
    case 'rad': return { unit: '°', f: (v) => (v * 180) / Math.PI, dec: 1 }
    case 'rad/s': return { unit: '°/s', f: (v) => (v * 180) / Math.PI, dec: 1 }
    case 'kg': return m ? { unit: 'g', f: (v) => v * 1000, dec: 1 } : { unit: 'oz', f: (v) => v * 35.27396195, dec: 2 }
    case 'N': return m ? { unit: 'N', f: (v) => v, dec: 1 } : { unit: 'lbf', f: (v) => v * 0.2248089431, dec: 2 }
    case 'K': return m ? { unit: '°C', f: (v) => v - 273.15, dec: 1 } : { unit: '°F', f: (v) => ((v - 273.15) * 9) / 5 + 32, dec: 1 }
    case 'Pa': return m ? { unit: 'hPa', f: (v) => v / 100, dec: 1 } : { unit: 'inHg', f: (v) => v * 0.0002952998, dec: 2 }
    case '': return { unit: '', f: (v) => v, dec: 2 }
    default: return { unit: u, f: (v) => v, dec: 2 }
  }
}

export const nf = (v: number | null | undefined, dec = 2): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const d = a >= 1000 ? 0 : a >= 100 ? Math.min(dec, 1) : dec
  return v.toFixed(d).replace(/\.?0+$/, (m) => (m.includes('.') ? '' : m))
}

export const PRESETS: { id: string; label: string; keys: string[] }[] = [
  { id: 'profile', label: 'Flight profile', keys: ['altitude', 'vertical_velocity'] },
  { id: 'accel', label: 'Acceleration', keys: ['vertical_acceleration', 'thrust', 'drag_force'] },
  { id: 'stab', label: 'Stability', keys: ['stability_margin_calibers', 'mach_number'] },
  { id: 'cgcp', label: 'CG / CP', keys: ['cg_location', 'cp_location'] },
  { id: 'attitude', label: 'Attitude', keys: ['angle_of_attack', 'vertical_orientation_zenith'] }
]

/** Friendly names for the commonly-used variables; falls back to the engine's own name. */
export const NICE: Record<string, string> = {
  altitude: 'Altitude', vertical_velocity: 'Vertical velocity', total_velocity: 'Speed', vertical_acceleration: 'Vertical acceleration', total_acceleration: 'Acceleration',
  mach_number: 'Mach number', thrust: 'Thrust', drag_force: 'Drag', stability_margin_calibers: 'Stability (cal)', mass: 'Mass', cg_location: 'CG position', cp_location: 'CP position',
  angle_of_attack: 'Angle of attack', lateral_distance: 'Lateral distance', drag_coefficient: 'Drag coefficient', air_temperature: 'Air temperature', air_pressure: 'Air pressure',
  vertical_orientation_zenith: 'Vertical orientation (zenith)', thrust_to_weight_ratio: 'Thrust-to-weight', wind_velocity: 'Wind speed', lateral_velocity: 'Lateral velocity', speed_of_sound: 'Speed of sound'
}
