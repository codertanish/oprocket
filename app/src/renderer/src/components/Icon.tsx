import type { ReactNode } from 'react'
import { partIconBody } from './partIcons'

// One drawn icon family: 16px grid, 1.4 stroke, round caps. Component glyphs show each part's actual silhouette.
const P: Record<string, ReactNode> = {
  // ---- rocket parts
  Rocket: <><path d="M3 8c0-2.6 2.2-4.6 5-5 2.8.4 5 2.4 5 5v0H3Z" /><path d="M3 8v3h10V8" /><path d="M6 11v2.5M10 11v2.5" /></>,
  AxialStage: <><rect x="4.5" y="2.5" width="7" height="11" rx="1" /><path d="M4.5 6.5h7M4.5 9.5h7" /></>,
  ParallelStage: <><rect x="2.5" y="3" width="4" height="10" rx="1" /><rect x="9.5" y="3" width="4" height="10" rx="1" /></>,
  PodSet: <><rect x="2.5" y="4.5" width="3.5" height="7" rx="1" /><rect x="10" y="4.5" width="3.5" height="7" rx="1" /><path d="M6 8h4" /></>,
  NoseCone: <><path d="M2.5 8c3-5 7-5.5 11-1.2v2.4c-4 4.3-8 3.8-11-1.2Z" /></>,
  BodyTube: <><rect x="2" y="4.5" width="12" height="7" rx="1" /><path d="M5 4.5v7" /></>,
  Transition: <><path d="M2.5 5.5h3l5.5-2v9l-5.5-2h-3Z" /></>,
  TrapezoidFinSet: <><path d="M3 13.5V3.2l8 3.8-2.5 6.5Z" transform="rotate(0)" /></>,
  EllipticalFinSet: <><path d="M3 13.5c0-7 4-10 9-10 0 4-2.5 8.5-9 10Z" /></>,
  FreeformFinSet: <><path d="M3 13.5 5 3.5l3.5 4 4-2-1 8Z" /></>,
  TubeFinSet: <><circle cx="8" cy="8" r="2.5" /><circle cx="3.8" cy="8" r="1.4" /><circle cx="12.2" cy="8" r="1.4" /></>,
  LaunchLug: <><rect x="3" y="6" width="10" height="3.5" rx="1.7" /><path d="M2 12h12" /></>,
  RailButton: <><path d="M3 12h10M5.5 12V7.5h5V12M4 7.5h8" /></>,
  InnerTube: <><rect x="2.5" y="5.5" width="11" height="5" rx="1" /><rect x="2.5" y="7.2" width="11" height="1.6" /></>,
  TubeCoupler: <><rect x="4" y="4" width="8" height="8" rx="1" /><path d="M2 8h12" /></>,
  CenteringRing: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="2.6" /></>,
  Bulkhead: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v6M5 8h6" /></>,
  EngineBlock: <><rect x="3" y="5" width="10" height="6" rx="1" /><path d="M7 5v6" /></>,
  Parachute: <><path d="M2.5 7.5C2.5 4.5 5 2.5 8 2.5s5.5 2 5.5 5Z" /><path d="M2.5 7.5 8 13.5l5.5-6M8 7.5v6" /></>,
  Streamer: <><path d="M2.5 4.5c3 2 4-2 6.5 0s3 2 4.5 0v3c-2 2-3 2-4.5 0S5.5 9.5 2.5 7.5Z" /></>,
  ShockCord: <><path d="M2.5 11c2-6 3.5 2 5.5-3s3.5-2 5.5-4" /></>,
  MassComponent: <><path d="M4 12.5 5.5 5h5L12 12.5Z" /><circle cx="8" cy="3.8" r="1.1" /></>,
  Sleeve: <><rect x="2" y="4.5" width="12" height="7" rx="3" /></>,
  ThicknessRingComponent: <><circle cx="8" cy="8" r="5" /><circle cx="8" cy="8" r="3" /></>,
  // ---- UI
  plus: <path d="M8 3.2v9.6M3.2 8h9.6" />,
  minus: <path d="M3.5 8h9" />,
  x: <path d="M4 4l8 8M12 4l-8 8" />,
  check: <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />,
  chevR: <path d="M6 3.5 10.5 8 6 12.5" />,
  chevD: <path d="M3.5 6 8 10.5 12.5 6" />,
  chevU: <path d="M3.5 10 8 5.5l4.5 4.5" />,
  up: <path d="M8 12.5v-9M4 7l4-3.5L12 7" />,
  down: <path d="M8 3.5v9M4 9l4 3.5L12 9" />,
  trash: <><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" /></>,
  copy: <><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" /><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></>,
  undo: <><path d="M4 6.5h5.5a3 3 0 0 1 0 6H6" /><path d="M6.5 3.8 3.8 6.5l2.7 2.7" /></>,
  redo: <><path d="M12 6.5H6.5a3 3 0 0 0 0 6H10" /><path d="M9.5 3.8l2.7 2.7-2.7 2.7" /></>,
  save: <><path d="M3 3.5a1 1 0 0 1 1-1h6.5L13 5v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /><path d="M5.5 2.5v3h4v-3M5.5 13.5V9h5v4.5" /></>,
  open: <path d="M2.5 12.5v-8a1 1 0 0 1 1-1h3l1.5 1.8h4.5a1 1 0 0 1 1 1v1.2M2.5 12.5l1.8-5h9.7l-1.8 5Z" />,
  file: <path d="M4 2.5h5l3 3v8H4ZM9 2.5v3h3" />,
  play: <path d="M5 3.2v9.6L12.8 8Z" />,
  search: <><circle cx="7" cy="7" r="4" /><path d="m10 10 3.5 3.5" /></>,
  download: <path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10" />,
  image: <><rect x="2.5" y="3" width="11" height="10" rx="1.2" /><circle cx="6" cy="6.5" r="1" /><path d="m3 12 3.5-3.5 2.5 2.5 2-2 2.5 2.5" /></>,
  sun: <><circle cx="8" cy="8" r="2.8" /><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" /></>,
  moon: <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z" />,
  monitor: <><rect x="2" y="3" width="12" height="8" rx="1" /><path d="M6 13.5h4M8 11v2.5" /></>,
  ruler: <path d="M2.5 10.5 10.5 2.5l3 3-8 8ZM5 8l1.5 1.5M7 6l1.5 1.5M9 4l1.5 1.5" />,
  warn: <><path d="M8 2.5 14 13H2Z" /><path d="M8 6.5v3M8 11.3v.2" /></>,
  info: <><circle cx="8" cy="8" r="5.8" /><path d="M8 7.3v3.5M8 5.2v.2" /></>,
  motor: <><path d="M3 5.5h8l2 1.5v2l-2 1.5H3Z" /><path d="M5.5 5.5v5M8 5.5v5" /><path d="M13 8h1.5" /></>,
  chart: <><path d="M2.5 2.5v11h11" /><path d="m4.5 10 3-3.5 2 2 3.5-4.5" /></>,
  design: <><path d="M3 13V6l3-3.5L9 6v7" /><path d="M9 13V8l2.5-2.5L14 8v5M2 13h12" /></>,
  cursor: <path d="M4 2.5 12 8l-3.4.9L7 12.5Z" />,
  hand: <><path d="M5.5 8V4a1 1 0 0 1 2 0v3M7.5 7V3a1 1 0 0 1 2 0v4M9.5 7V4a1 1 0 0 1 2 0v5.5c0 2.5-1.5 4-4 4-2 0-3-1-4-2.5L3 9a1 1 0 0 1 1.5-1.2L5.5 9" /></>,
  grip: <><circle cx="6" cy="4" r=".7" /><circle cx="10" cy="4" r=".7" /><circle cx="6" cy="8" r=".7" /><circle cx="10" cy="8" r=".7" /><circle cx="6" cy="12" r=".7" /><circle cx="10" cy="12" r=".7" /></>,
  fit: <path d="M2.5 6V3.5H5M11 3.5h2.5V6M13.5 10v2.5H11M5 12.5H2.5V10" />,
  pin: <path d="M9.5 2.5 13.5 6.5l-2 .5-2.5 3 .3 2.5L7.5 11 4 14.5M6.2 6.2 9.8 9.8" />,
  external: <path d="M9 3.5h3.5V7M12.5 3.5 7 9M6 4.5H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2" />,
  table: <><rect x="2.5" y="3" width="11" height="10" rx="1" /><path d="M2.5 6.5h11M2.5 9.8h11M7 6.5V13" /></>,
  dup: <><rect x="2.5" y="2.5" width="8" height="8" rx="1" /><path d="M6 13.5h6.5a1 1 0 0 0 1-1V6" /></>,
  more: <><circle cx="3.5" cy="8" r=".9" /><circle cx="8" cy="8" r=".9" /><circle cx="12.5" cy="8" r=".9" /></>
}

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }): ReactNode {
  const part = partIconBody(name)
  if (part) {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {part}
      </svg>
    )
  }
  const body = P[name] ?? P.MassComponent
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {body}
    </svg>
  )
}

export function Logo({ size = 22 }: { size?: number }): ReactNode {
  // the centre-of-gravity mark every rocket drawing carries: a circle with two opposite quarters filled
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="12" fill="none" stroke="var(--ink)" strokeWidth="2.4" />
      <path d="M16 4a12 12 0 0 1 12 12H16Z" fill="var(--accent)" />
      <path d="M16 28A12 12 0 0 1 4 16h12Z" fill="var(--accent)" />
      <path d="M2 16h28M16 2v28" stroke="var(--ink)" strokeWidth="2.4" />
    </svg>
  )
}
