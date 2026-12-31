import type { ConfigMotor, MotorInfo, TreeNode } from '@shared/types'
import { trim } from './units'

export const DIAMETERS = [13, 18, 24, 29, 38, 54, 75, 98]
export const CLASSES = ['1/2A', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O']

/** Inside diameter of a motor mount in millimetres. */
export function innerDiameterMm(n: TreeNode): number | null {
  const p = n.properties.find((q) => q.name === 'innerRadius')
  return p && typeof p.value === 'number' ? p.value * 2000 : null
}

/** The largest standard motor diameter that fits in a mount of the given inside diameter. */
export function suggestDiameter(mm: number | null): number | null {
  if (mm === null) return null
  const fit = DIAMETERS.filter((d) => d <= mm + 0.6)
  return fit.length ? fit[fit.length - 1] : null
}

export const isPlugged = (delay: number | null | undefined): boolean => delay === null || delay === undefined || delay >= 900

export function delayText(m: Pick<ConfigMotor, 'delay' | 'plugged'>): string {
  if (m.plugged || m.delay === null) return 'plugged'
  if (m.delay <= 0) return 'no delay'
  return `${trim(m.delay, 1)} s delay`
}

const timedDelays = (info: MotorInfo): number[] => info.delays.filter((d): d is number => d !== null && d < 900)
export const hasPlugged = (info: MotorInfo): boolean => info.delays.some((d) => d === null || d >= 900)

/** Standard ejection delays in seconds; 999 stands for "plugged". */
export function delayChoices(info: MotorInfo): { timed: number[]; plugged: boolean } { return { timed: timedDelays(info), plugged: hasPlugged(info) } }

export function defaultDelay(info: MotorInfo): number {
  const t = timedDelays(info)
  return t.find((d) => d > 0) ?? t[0] ?? (hasPlugged(info) ? 999 : 0)
}

/** "C6-5" style label for a motor assigned in a configuration. */
export function motorLabel(m: ConfigMotor): string {
  return `${m.motor}${!m.plugged && m.delay !== null && m.delay > 0 ? `-${trim(m.delay, 0)}` : ''}`
}

// Total impulse ranges (newton-seconds) of the standard impulse classes: each letter is a doubling of the one before.
const BOUNDS: [string, number, number][] = [
  ['1/2A', 0.3125, 0.625], ['A', 0.626, 1.25], ['B', 1.26, 2.5], ['C', 2.51, 5], ['D', 5.01, 10], ['E', 10.01, 20], ['F', 20.01, 40], ['G', 40.01, 80],
  ['H', 80.01, 160], ['I', 160.01, 320], ['J', 320.01, 640], ['K', 640.01, 1280], ['L', 1280.01, 2560], ['M', 2560.01, 5120], ['N', 5120.01, 10240], ['O', 10240.01, 20480]
]
const USE: Record<string, string> = {
  '1/2A': 'Tiny model rockets – mini engines, very light rockets.',
  A: 'Small model rockets, low altitude (a few hundred feet).',
  B: 'Small and medium model rockets; the common beginner motors.',
  C: 'Typical model rockets, up to about 1000 ft (300 m) with a light rocket.',
  D: 'Larger model rockets, often used with two-stage designs.',
  E: 'Large model rockets and small sport rockets.',
  F: 'Mid-power sport rockets.',
  G: 'The top of the low / mid-power range (up to 80 Ns).',
  H: 'High power rocketry starts here. NAR / Tripoli certification (Level 1 covers H and I) is normally required to buy and fly these.',
  I: 'High power, Level 1 certification range (H–I).',
  J: 'High power, Level 2 certification range (J–L).',
  K: 'High power, Level 2.', L: 'High power, Level 2 / entry to Level 3 flights.',
  M: 'High power, Level 3 certification range (M–O).', N: 'High power, Level 3.', O: 'High power, Level 3, very large rockets.'
}
/** Tooltip text for an impulse class letter. */
export function powerClassTip(cls: string): { title: string; text: string } {
  const b = BOUNDS.find((x) => x[0] === cls)
  if (!b) return { title: `Class ${cls}`, text: 'Impulse class of the motor.' }
  return { title: `Class ${cls} motor`, text: `Total impulse ${trim(b[1], 2)}–${trim(b[2], 2)} Ns (each letter is double the one before).\n${USE[cls] ?? ''}\nTotal impulse is thrust × burn time – the energy the motor delivers.` }
}
export const POWER_OVERVIEW = 'Letters sort motors by total impulse (thrust × time, in newton-seconds). Each letter doubles the one before: A tops out at 1.25 Ns, B at 2.5, C at 5, D at 10 … G at 80. H and above is “high power”, which normally needs a certification.'
