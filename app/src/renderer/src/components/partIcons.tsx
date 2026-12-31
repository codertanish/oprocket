import type { ReactNode } from 'react'

// Part pictograms. 24px grid, side view with the nose to the left (as in the design view), drawn as the
// part itself. Outline in currentColor, solid areas as the same colour at low opacity.
const F = { fill: 'currentColor', fillOpacity: 0.14 } as const
const D = { strokeDasharray: '2 2', opacity: 0.55 } as const

export const PART_ICONS: Record<string, ReactNode> = {
  Rocket: <>
    <path d="M2.5 12c2.6-3.4 5-3.9 7.5-3.9h8v7.8h-8c-2.5 0-4.9-.5-7.5-3.9Z" {...F} />
    <path d="M15 8.1 18.5 4h2.5l-2 4.1M15 15.9 18.5 20h2.5l-2-4.1" /><path d="M18 10.5h3v3h-3" />
  </>,
  AxialStage: <>
    <rect x="2.5" y="7" width="9" height="10" rx="1" {...F} /><rect x="14" y="7" width="7.5" height="10" rx="1" {...F} />
    <path d="M12.5 12h.1" strokeWidth="2.2" />
  </>,
  ParallelStage: <>
    <rect x="9" y="3.5" width="12.5" height="8" rx="1" {...D} />
    <path d="M2.5 17c1.6-2.2 3-2.5 4.5-2.5h10.5v5H7c-1.5 0-2.9-.3-4.5-2.5Z" {...F} />
  </>,
  PodSet: <>
    <rect x="2.5" y="10" width="19" height="4" rx="1" {...D} />
    <rect x="7" y="3.5" width="10" height="5" rx="2.5" {...F} /><rect x="7" y="15.5" width="10" height="5" rx="2.5" {...F} />
  </>,
  NoseCone: <path d="M2.5 12C6 7 12 6 21.5 6v12C12 18 6 17 2.5 12Z" {...F} />,
  BodyTube: <><rect x="2.5" y="6" width="19" height="12" rx="1" {...F} /><path d="M6.5 6v12M17.5 6v12" opacity=".5" /></>,
  Transition: <><path d="M2.5 8.5h5.5L21.5 4.5v15L8 15.5H2.5Z" {...F} /><path d="M8 8.5v7" opacity=".5" /></>,
  TrapezoidFinSet: <>
    <rect x="2.5" y="17" width="19" height="4" rx=".8" {...D} />
    <path d="M5 17 11.5 5h6.5l1.5 12Z" {...F} />
  </>,
  EllipticalFinSet: <>
    <rect x="2.5" y="17" width="19" height="4" rx=".8" {...D} />
    <path d="M5 17a7 12 0 0 1 14 0Z" {...F} />
  </>,
  FreeformFinSet: <>
    <rect x="2.5" y="17" width="19" height="4" rx=".8" {...D} />
    <path d="M5 17 8 6l5 4 5-5 1.5 12Z" {...F} />
    <circle cx="8" cy="6" r="1.1" fill="currentColor" /><circle cx="13" cy="10" r="1.1" fill="currentColor" /><circle cx="18" cy="5" r="1.1" fill="currentColor" />
  </>,
  TubeFinSet: <>
    <circle cx="12" cy="10.5" r="4.6" {...F} />
    <circle cx="5.6" cy="16" r="2.6" /><circle cx="18.4" cy="16" r="2.6" /><circle cx="12" cy="19.5" r="2.2" opacity="0" />
  </>,
  LaunchLug: <>
    <rect x="2.5" y="13" width="19" height="7" rx="1" {...D} />
    <rect x="7" y="8" width="10" height="5" rx="2.5" {...F} /><path d="M7 10.5h10" opacity=".5" />
  </>,
  RailButton: <>
    <rect x="2.5" y="14" width="19" height="6" rx="1" {...D} />
    <path d="M9.5 14h5M11 14V9.5M13 14V9.5" /><rect x="8" y="5.5" width="8" height="4" rx="1.2" {...F} />
  </>,
  Sleeve: <><rect x="2.5" y="6" width="19" height="12" rx="3.5" {...F} /><path d="M2.5 9.5h19M2.5 14.5h19" opacity=".45" /></>,
  InnerTube: <>
    <rect x="2.5" y="4.5" width="19" height="15" rx="1.5" {...D} />
    <rect x="5.5" y="9" width="16" height="6" rx=".8" {...F} /><path d="M5.5 12h16" opacity=".45" />
  </>,
  TubeCoupler: <>
    <rect x="2" y="5.5" width="9" height="13" rx="1" {...D} /><rect x="13" y="5.5" width="9" height="13" rx="1" {...D} />
    <rect x="7.5" y="8" width="9" height="8" rx=".8" {...F} />
  </>,
  CenteringRing: <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 4.3a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Z" fillRule="evenodd" {...F} />,
  Bulkhead: <><circle cx="12" cy="12" r="8.5" {...F} /><circle cx="12" cy="12" r="1.8" /></>,
  EngineBlock: <>
    <rect x="2.5" y="6" width="19" height="12" rx="1" {...D} />
    <rect x="2.5" y="6" width="5" height="4" {...F} /><rect x="2.5" y="14" width="5" height="4" {...F} />
  </>,
  Parachute: <>
    <path d="M3 11c0-5 4-8 9-8s9 3 9 8c-1.5-1.5-3-1.5-4.5 0-1.5-1.5-3-1.5-4.5 0-1.5-1.5-3-1.5-4.5 0C6 9.5 4.5 9.5 3 11Z" {...F} />
    <path d="M3 11l8.5 8.5M21 11l-8.5 8.5M7.5 10.8l4 8.7M16.5 10.8l-4 8.7M12 7v12.5" opacity=".7" /><rect x="10.5" y="19.5" width="3" height="2.2" rx=".6" fill="currentColor" />
  </>,
  Streamer: <>
    <path d="M2.5 12.5 6 10" /><path d="M6 8.5c3-2.5 5 2 8-.5s5 .5 7.5-.5v5.5c-2.5 1-4.5-2-7.5.5s-5-2-8-.5Z" {...F} />
  </>,
  ShockCord: <>
    <path d="M4.5 17.5c2.5-9 4.5 3 7.5-3.5s5-7 7.5-6" /><circle cx="4.5" cy="17.5" r="1.7" fill="currentColor" /><circle cx="19.5" cy="8" r="1.7" fill="currentColor" />
  </>,
  MassComponent: <>
    <path d="M5.5 20.5 8 9.5h8l2.5 11Z" {...F} /><circle cx="12" cy="6.3" r="2.5" />
  </>
}

export function partIconBody(name: string): ReactNode | null { return PART_ICONS[name] ?? null }
