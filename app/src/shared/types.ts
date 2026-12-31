// Types shared by main, preload and renderer. Mirrors docs/PROTOCOL.md (everything SI / radians).

export type PropKind = 'number' | 'int' | 'boolean' | 'string' | 'enum'
export interface Prop {
  name: string
  label: string
  kind: PropKind
  value: number | boolean | string | null
  readOnly: boolean
  quantity?: string
  options?: string[]
}

export type Geometry =
  | { kind: 'body'; profile: [number, number][]; length: number; foreRadius: number; aftRadius: number }
  | { kind: 'fin'; points: [number, number][]; count: number; baseRotation: number; bodyRadius: number }
  | { kind: 'box'; length: number; radius: number }
  | { kind: 'none' }

export interface TreeNode {
  id: string
  type: string
  typeLabel: string
  name: string
  absX: number
  length: number
  mass: number
  totalMass: number
  cg?: { x: number; y: number; z: number; weight: number }
  massOverridden: boolean
  motorMount?: boolean
  /** Catalogue part this component is based on (null/absent = custom dimensions). */
  preset?: { presetId: string; manufacturer: string; partNo: string; description?: string; type?: string } | null
  instances?: { x: number; y: number; z: number }[]
  geometry: Geometry
  properties: Prop[]
  children: TreeNode[]
}

export interface Summary {
  name: string
  configId: string
  length: number
  referenceLength: number
  maxDiameter: number
  stageCount: number
  launchMass: number
  burnoutMass: number
  structureMass: number
  launchCgX: number
  burnoutCgX: number
  hasMotors: boolean
  cpX: number
  stabilityCalibers: number
  stabilityCalibersBurnout: number
  warnings: string[]
  error?: string
}

export interface RocketState { docId: string; tree: TreeNode; summary: Summary }
export interface DocSummary { docId: string; name: string; path: string | null; simulationCount: number; loadWarnings?: string[] }

export interface CatalogType { type: string; category: string; label: string }

export interface ConfigMotor {
  mountId: string; mountComponentId: string; mountName: string; motor: string; delay: number | null; plugged?: boolean; digest?: string
  motorCount?: number
  ignitionEvent?: string; ignitionDelay?: number; ignitionOverridden?: boolean; ignitionOptions?: string[]
}
export interface StageSeparation {
  stageId: string; stageName: string; stageNumber: number; parallel: boolean
  event: string; delay: number; altitude: number | null; eventOptions: string[]
}
export interface FlightConfig { id: string; name: string; nameOverridden?: boolean; nameRaw?: string; hasMotors: boolean; selected: boolean; motors: ConfigMotor[]; separations?: StageSeparation[] }

export interface MotorInfo {
  digest: string
  manufacturer: string
  designation: string
  commonName: string
  diameter: number
  length: number
  type: string
  totalImpulse: number
  averageThrust: number
  maxThrust: number
  burnTime: number
  launchMass: number
  burnoutMass: number
  propellantMass: number
  delays: (number | null)[] // null = plugged (no ejection charge)
}
export interface MotorSet {
  manufacturer: string
  designation: string
  commonName: string
  diameter: number
  length: number
  totalImpulse: number
  impulseClass: string
  type: string
  motors: MotorInfo[]
}
export interface MotorDetail extends MotorInfo { time: number[]; thrust: number[] }

export interface FlightSummary {
  maxAltitude: number
  maxVelocity: number
  maxAcceleration: number
  maxMach: number
  timeToApogee: number
  flightTime: number
  groundHitVelocity: number
  launchRodVelocity: number
  deploymentVelocity: number
  optimumDelay: number
}
export interface SimBrief {
  id: string
  name: string
  status: string
  configId: string
  configName: string
  summary?: FlightSummary
}
export interface FlightEvent { type: string; label: string; time: number; source?: string }
export interface FlightVar { key: string; name: string; symbol: string; unit: string }
export interface FlightBranch {
  name: string
  points: number
  events: FlightEvent[]
  variables: FlightVar[]
  data: Record<string, number[]>
}
export interface SimResults {
  simulation: SimBrief
  summary: FlightSummary
  warnings: string[]
  branches: FlightBranch[]
  computeMillis?: number
}

export type EngineStatus =
  | { state: 'starting'; attempt: number }
  | { state: 'ready'; epoch: number; info: { engine: string; openrocketVersion: string; java: string } }
  | { state: 'error'; message: string; kind: 'missing-jar' | 'missing-java' | 'crashed' | 'other' }

export interface RecentFile { path: string; name: string; openedAt: number }
export interface ExampleFile { name: string; path: string }

export interface OpenFileResult { path: string }

export type MenuAction =
  | 'new' | 'open' | 'save' | 'saveAs' | 'close' | 'undo' | 'redo'
  | 'tab:design' | 'tab:motors' | 'tab:simulate' | 'tab:parts'
  | 'fit' | 'units' | 'theme' | 'delete' | 'rename' | 'duplicate' | 'about'
  | 'cut' | 'copy' | 'paste' | 'selectAll'
  | 'cad:import' | 'cad:export'

/** A CAD file the user picked to import (STEP / CSV / JSON text). */
export interface CadFileIn { path: string; name: string; text: string }
/** One file of a CAD export: text, or bytes for binary STL. */
export interface CadFileOut { name: string; text?: string; bytes?: Uint8Array }

export interface DocStateReport { docId: string | null; name: string; path: string | null; dirty: boolean }

/** The typed API exposed to the renderer through contextBridge. */
export interface OprocketApi {
  platform: string
  engine: {
    call<T = any>(method: string, params?: Record<string, unknown>): Promise<T>
    status(): Promise<EngineStatus>
    restart(): Promise<void>
    onStatus(cb: (s: EngineStatus) => void): () => void
  }
  files: {
    pickOpen(): Promise<string | null>
    pickSaveAs(suggestedName: string): Promise<string | null>
    pickSaveCsv(suggestedName: string): Promise<string | null>
    savePng(suggestedName: string, dataUrl: string): Promise<string | null>
    /** Ask for a file name (extension `ext`, e.g. "json") and write `text` (UTF-8) to it. Returns the path, or null when cancelled. */
    saveText(suggestedName: string, ext: string, label: string, text: string): Promise<string | null>
    recent(): Promise<RecentFile[]>
    addRecent(path: string): Promise<RecentFile[]>
    removeRecent(path: string): Promise<RecentFile[]>
    examples(): Promise<ExampleFile[]>
    reveal(path: string): Promise<void>
  }
  cad: {
    /** Ask for a STEP / parts-table file and return its text. null when cancelled. */
    pickImport(): Promise<CadFileIn | null>
    /** One file: Save dialog. Several: pick a folder. Returns the written paths, null when cancelled. */
    saveFiles(files: CadFileOut[]): Promise<string[] | null>
  }
  /** Write plain text and/or a PNG image (data URL) to the system clipboard. */
  clipboard: { write(c: { text?: string; imageDataUrl?: string }): Promise<void> }
  doc: {
    /** Renderer tells main the state of the active document (title, dirty guard, save-on-close). */
    report(s: DocStateReport): void
    confirmDiscard(name: string): Promise<'save' | 'discard' | 'cancel'>
    onSaved(cb: () => void): () => void
  }
  onMenu(cb: (a: MenuAction) => void): () => void
  onOpenPath(cb: (path: string) => void): () => void
  /** Path passed on the command line / file association before the renderer was ready. */
  takePendingOpen(): Promise<string | null>
  setTheme(t: 'system' | 'light' | 'dark'): void
}

export const IPC = {
  engineCall: 'engine:call',
  engineStatus: 'engine:status',
  engineStatusEvent: 'engine:status-event',
  engineRestart: 'engine:restart',
  pickOpen: 'files:pick-open',
  pickSaveAs: 'files:pick-save',
  pickSaveCsv: 'files:pick-csv',
  savePng: 'files:save-png',
  saveText: 'files:save-text',
  clipboardWrite: 'clipboard:write',
  cadPickImport: 'cad:pick-import',
  cadSaveFiles: 'cad:save-files',
  recent: 'files:recent',
  addRecent: 'files:add-recent',
  removeRecent: 'files:remove-recent',
  examples: 'files:examples',
  reveal: 'files:reveal',
  docReport: 'doc:report',
  docConfirmDiscard: 'doc:confirm-discard',
  docSaved: 'doc:saved',
  menu: 'menu:action',
  openPath: 'app:open-path',
  pendingOpen: 'app:pending-open',
  setTheme: 'app:set-theme'
} as const
