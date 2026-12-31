/**
 * Which component types can be placed inside which parent types.
 *
 * This table was generated empirically against the real engine (OpenRocket 24.12 `isCompatible`) by trying
 * every type under every parent type; it is only used to give actionable error messages and to pick a
 * default parent. The engine remains the source of truth and still validates every add/move.
 */
export const VALID_PARENTS: Record<string, string[]> = {
  AxialStage: ["Rocket"],
  ParallelStage: ["BodyTube"],
  PodSet: ["BodyTube"],
  NoseCone: ["AxialStage", "ParallelStage", "PodSet"],
  BodyTube: ["AxialStage", "ParallelStage", "PodSet"],
  Transition: ["AxialStage", "ParallelStage", "PodSet"],
  TrapezoidFinSet: ["BodyTube"],
  EllipticalFinSet: ["BodyTube"],
  FreeformFinSet: ["NoseCone", "BodyTube", "Transition"],
  TubeFinSet: ["BodyTube"],
  LaunchLug: ["BodyTube"],
  RailButton: ["BodyTube"],
  InnerTube: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  TubeCoupler: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  CenteringRing: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  Bulkhead: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  EngineBlock: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  Parachute: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  Streamer: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  ShockCord: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  MassComponent: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
  Sleeve: ["NoseCone", "BodyTube", "Transition", "InnerTube", "TubeCoupler"],
};

/** Parent type preferred when several parents are valid and the caller gave none. */
export const PREFERRED_PARENT: Record<string, string> = {
  NoseCone: "AxialStage",
  BodyTube: "AxialStage",
  Transition: "AxialStage",
  FreeformFinSet: "BodyTube",
};

export function validParentTypes(type: string): string[] {
  return VALID_PARENTS[type] ?? [];
}
