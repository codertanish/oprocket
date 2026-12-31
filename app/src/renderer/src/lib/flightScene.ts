// three.js view of a simulated flight (the Visualizer tab). All maths lives in flightPath.ts; this file only draws:
// the rocket (same geometry as the Design-tab 3D view, split by stage), its trajectory, the ground grid, the launch pad and the camera.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Scene3D } from '@/lib/scene3d'
import { fitDistance } from '@/lib/scene3d'
import { readTheme, color, revolveGeometry, finGeometry, ringGeometry, cylinderGeometry, type Theme } from '@/lib/rocketMeshes'
import {
  gridPlan, niceStep, plumeLevel, poseAt, seriesAt, stageOwners, windBlowVector, locate,
  type BranchPlan, type FlightTracks, type StageDef, type V3
} from '@/lib/flightPath'

export type CameraMode = 'follow' | 'orbit' | 'side' | 'top'
export interface ViewOptions { path: boolean; velocity: boolean; wind: boolean; plume: boolean }

export interface FlightSceneInput {
  flight: FlightTracks
  scene: Scene3D
  stages: StageDef[]
  plan: BranchPlan[]
  /** component id -> stage id */
  stageOf: Map<string, string>
  /** component id -> css colour the designer gave it */
  colors: Map<string, string>
  imperial: boolean
}

interface RocketObj {
  root: THREE.Group
  anchor: THREE.Group
  plume: THREE.Group
  plumeOuter: THREE.Mesh
  plumeCore: THREE.Mesh
  marker: THREE.Points
}
interface PathObj { future: THREE.Line; flown: THREE.Line; head: THREE.Line; headGeom: THREE.BufferGeometry }

const M_TO_FT = 3.280839895
const BRANCH_COLORS = ['', '#2f7dd1', '#27a06c', '#8f5fd1', '#c98a14']

export class FlightView {
  readonly canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(32, 1, 0.02, 1e5)
  private controls: OrbitControls
  private stuff = new THREE.Group() // everything that belongs to the current flight
  private theme: Theme
  private input: FlightSceneInput | null = null
  private stageGroups = new Map<string, THREE.Group>()
  private rockets: RocketObj[] = []
  private paths: PathObj[] = []
  private arrowV = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 1, 0xdd4f1a, 0.25, 0.12)
  private arrowW = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x888888, 0.25, 0.12)
  private drop: THREE.Line
  private dropGeom = new THREE.BufferGeometry()
  private altLabels: { el: HTMLElement; y: number }[] = []
  private mode: CameraMode = 'orbit'
  private opts: ViewOptions = { path: true, velocity: false, wind: true, plume: true }
  private time = 0
  private focusBranch = 0
  private focusPos = new THREE.Vector3()
  private rocketLen = 1
  private bodyR = 0.02
  private stageMaxX = new Map<string, number>()
  private ownerKey = ''
  private maxThrust: number[] = []
  private extent = 100
  private tween: { t0: number; dur: number; p0: THREE.Vector3; t0v: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 } | null = null
  private raf = 0
  private disposed = false
  private w = 0
  private h = 0
  private ro: ResizeObserver
  private mq: MediaQueryList
  private mo: MutationObserver
  private inset = { top: 0, right: 0, bottom: 0, left: 0 }
  private cleanups: (() => void)[] = []

  constructor(private host: HTMLElement, private cb: { lost: (lost: boolean) => void }) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.canvas = this.renderer.domElement
    this.canvas.className = 'v3d-canvas fv-canvas'
    this.canvas.style.touchAction = 'none'
    host.prepend(this.canvas)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x000000, 0)
    this.theme = readTheme(host)

    // lights live on the camera, so the shading is the same from every side
    this.scene.add(this.camera)
    this.camera.add(new THREE.HemisphereLight(0xffffff, 0x8a8f9c, 1.15))
    const key = new THREE.DirectionalLight(0xffffff, 2.3); key.position.set(-3, 4, 5)
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.8); fill.position.set(5, -1.5, 3)
    const rim = new THREE.DirectionalLight(0xffffff, 1.1); rim.position.set(1, 3, -6)
    for (const l of [key, fill, rim]) { this.camera.add(l); l.target.position.set(0, 0, -10); this.camera.add(l.target) }
    this.scene.add(this.stuff)
    this.arrowV.visible = false; this.arrowW.visible = false
    this.scene.add(this.arrowV, this.arrowW)
    this.dropGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
    this.drop = new THREE.Line(this.dropGeom, new THREE.LineDashedMaterial({ color: 0x888888, dashSize: 1, gapSize: 1, transparent: true, opacity: 0.6 }))
    this.drop.frustumCulled = false
    this.scene.add(this.drop)

    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.14
    this.controls.screenSpacePanning = true
    this.controls.zoomToCursor = false
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
    this.controls.addEventListener('change', () => this.request())

    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void): void => {
      this.canvas.addEventListener(t, f as EventListener); this.cleanups.push(() => this.canvas.removeEventListener(t, f as EventListener))
    }
    on('pointerdown', () => { this.tween = null })
    on('dblclick', () => this.setMode(this.mode))
    const onLost = (e: Event): void => { e.preventDefault(); this.cb.lost(true) }
    const onRestored = (): void => { this.cb.lost(false); this.request() }
    this.canvas.addEventListener('webglcontextlost', onLost)
    this.canvas.addEventListener('webglcontextrestored', onRestored)
    this.cleanups.push(() => { this.canvas.removeEventListener('webglcontextlost', onLost); this.canvas.removeEventListener('webglcontextrestored', onRestored) })

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.mq = window.matchMedia('(prefers-color-scheme: dark)')
    const themeChanged = (): void => this.retheme()
    this.mq.addEventListener('change', themeChanged)
    this.cleanups.push(() => this.mq.removeEventListener('change', themeChanged))
    this.mo = new MutationObserver(themeChanged)
    this.mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
    this.resize()
  }

  // ------------------------------------------------------------------ frame loop (on demand)
  request(): void { if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(() => this.frame()) }

  private frame(): void {
    this.raf = 0
    if (this.disposed) return
    if (this.tween) {
      const t = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur)
      const e = 1 - Math.pow(1 - t, 3)
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e)
      this.controls.target.lerpVectors(this.tween.t0v, this.tween.t1, e)
      if (t >= 1) this.tween = null; else this.request()
    } else if (this.mode === 'follow') {
      const d = this.focusPos.clone().sub(this.controls.target)
      if (d.lengthSq() > 0) { this.camera.position.add(d); this.controls.target.copy(this.focusPos) }
    }
    this.controls.update()
    const dist = Math.max(this.camera.position.distanceTo(this.controls.target), 1e-3)
    this.camera.near = Math.max(0.01, dist * 0.01)
    this.camera.far = Math.max(dist * 40, this.extent * 8)
    this.camera.updateProjectionMatrix()
    this.updateOverlays(dist)
    this.renderer.render(this.scene, this.camera)
    this.placeLabels()
  }

  private resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight
    if (w === this.w && h === this.h) return
    const first = this.w < 2
    this.w = w; this.h = h
    if (w < 2 || h < 2) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.applyInsets()
    if (first && this.input) this.setMode(this.mode, false)
    this.request()
  }

  private retheme(): void {
    if (this.disposed) return
    this.theme = readTheme(this.host)
    if (this.input) {
      const i = this.input, p = this.camera.position.clone(), tg = this.controls.target.clone()
      this.input = null; this.setFlight(i); this.setTime(this.time)
      this.camera.position.copy(p); this.controls.target.copy(tg); this.tween = null
    }
  }

  // ------------------------------------------------------------------ building
  private clear(): void {
    const dispose = (o: THREE.Object3D): void => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mat = m.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose()
    }
    this.stuff.traverse(dispose)
    this.stuff.clear()
    this.stageGroups.clear(); this.rockets = []; this.paths = []; this.stageMaxX.clear(); this.maxThrust = []; this.ownerKey = '\u0000'
    for (const l of this.altLabels) l.el.remove()
    this.altLabels = []
  }

  private css(name: string, fb: string): string { return getComputedStyle(this.host).getPropertyValue(name).trim() || fb }

  setFlight(input: FlightSceneInput): void {
    this.theme = readTheme(this.host)
    this.input = input
    this.clear()
    const { flight, scene } = input
    this.rocketLen = Math.max(scene.length, 0.05)
    this.extent = Math.max(flight.maxHorizontal, flight.maxAltitude, 20)
    let br = 0
    for (const p of scene.parts) if (p.kind === 'revolve') for (const [, r] of p.profile) br = Math.max(br, r)
    this.bodyR = br > 0 ? br : Math.max(scene.maxR * 0.5, 0.01)

    this.buildStageGroups(input)
    this.buildGround(input)
    flight.tracks.forEach((tr, bi) => {
      this.buildPath(tr, bi)
      this.rockets.push(this.buildRocketObj(bi))
      let mx = 0
      const th2 = tr.series['thrust']
      if (th2) for (let i = 0; i < th2.length; i++) if (th2[i] > mx) mx = th2[i]
      this.maxThrust.push(mx)
    })
    const wc = color(this.theme.accent)
    ;(this.arrowV.line.material as THREE.LineBasicMaterial).color.copy(wc); (this.arrowV.cone.material as THREE.MeshBasicMaterial).color.copy(wc)
    const ink = color(this.css('--ink-2', '#444b55'))
    ;(this.arrowW.line.material as THREE.LineBasicMaterial).color.copy(ink); (this.arrowW.cone.material as THREE.MeshBasicMaterial).color.copy(ink)
    ;(this.drop.material as THREE.LineDashedMaterial).color.copy(ink)
    this.setMode(this.mode, false)
    this.setTime(this.time)
  }

  private buildStageGroups(input: FlightSceneInput): void {
    const { scene, stages, stageOf, colors } = input
    const th = this.theme
    const bodyC = color(th.body), finC = color(th.fin), lineC = color(th.line)
    const fallback = stages[0]?.id ?? '_'
    const groupFor = (id: string): THREE.Group => {
      let g = this.stageGroups.get(id)
      if (!g) { g = new THREE.Group(); this.stageGroups.set(id, g) }
      return g
    }
    for (const s of stages) groupFor(s.id)
    if (!stages.length) groupFor('_')
    const grow = (sid: string, x: number): void => { this.stageMaxX.set(sid, Math.max(this.stageMaxX.get(sid) ?? 0, x)) }
    for (const part of scene.parts) {
      const sid = stageOf.get(part.id) ?? fallback
      const g = groupFor(sid)
      const own = colors.get(part.id)
      try {
        if (part.kind === 'revolve') {
          const geom = revolveGeometry(part.profile)
          const base = own ? color(own) : bodyC
          const mat = new THREE.MeshStandardMaterial({ color: base.clone(), roughness: 0.5, metalness: 0.04, side: THREE.DoubleSide })
          const mesh = new THREE.Mesh(geom, mat)
          mesh.position.set(0, part.cy, part.cz)
          if (part.wall > 0.00005) {
            const prof = part.profile
            const innerProf = prof.map(([x, r]) => [x, Math.max(0, r - part.wall)] as [number, number])
            mesh.add(new THREE.Mesh(revolveGeometry(innerProf), mat))
            for (const i of [0, prof.length - 1]) {
              const ro = prof[i][1], ri = innerProf[i][1]
              if (ro - ri > 1e-6 && ro > 1e-6) mesh.add(new THREE.Mesh(ringGeometry(ri, ro, prof[i][0]), mat))
            }
          }
          // dark outline: an inflated back-face copy, the same trick as the Design view
          const thick = { value: 0.0017 }
          const hm = new THREE.MeshBasicMaterial({ color: lineC.clone(), side: THREE.BackSide })
          hm.onBeforeCompile = (shader) => {
            shader.uniforms.uThick = thick
            shader.vertexShader = 'uniform float uThick;\n' + shader.vertexShader.replace('#include <begin_vertex>', 'vec4 oMv = modelViewMatrix * vec4(position, 1.0);\nvec3 transformed = position + normalize(normal) * (-oMv.z) * uThick;')
          }
          mesh.add(new THREE.Mesh(geom, hm))
          g.add(mesh)
          for (const [x] of part.profile) grow(sid, x)
        } else if (part.kind === 'fin') {
          const geom = finGeometry(part.outline, part.thickness)
          const mat = new THREE.MeshStandardMaterial({ color: (own ? color(own) : finC).clone(), roughness: 0.6, metalness: 0.02 })
          const mesh = new THREE.Mesh(geom, mat)
          mesh.position.set(0, part.cy, part.cz)
          mesh.rotation.x = part.angle
          mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geom, 28), new THREE.LineBasicMaterial({ color: lineC.clone() })))
          g.add(mesh)
          for (const [x] of part.outline) grow(sid, x)
        } else if (part.kind === 'cylinder') {
          if (part.role === 'internal') continue
          const geom = cylinderGeometry(part.radius, part.length, part.hollow, part.inner)
          const mat = new THREE.MeshLambertMaterial({ color: (own ? color(own) : finC).clone(), side: THREE.DoubleSide })
          const mesh = new THREE.Mesh(geom, mat)
          mesh.position.set(part.x0 + part.length / 2, part.cy, part.cz)
          mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geom, 28), new THREE.LineBasicMaterial({ color: lineC.clone() })))
          g.add(mesh)
          grow(sid, part.x0 + part.length)
        } else if (part.kind === 'post') {
          const geom = new THREE.CylinderGeometry(part.radius, part.radius, part.height, 20)
          const mat = new THREE.MeshStandardMaterial({ color: (own ? color(own) : finC).clone(), roughness: 0.5, metalness: 0.1 })
          const mesh = new THREE.Mesh(geom, mat)
          mesh.rotation.x = part.angle
          mesh.position.set(part.x, part.cy + (part.height / 2) * Math.cos(part.angle), part.cz + (part.height / 2) * Math.sin(part.angle))
          g.add(mesh)
        }
      } catch (err) {
        console.warn('Visualizer: skipped a part', part.id, err)
      }
    }
  }

  private buildRocketObj(bi: number): RocketObj {
    const root = new THREE.Group()
    const anchor = new THREE.Group()
    root.add(anchor)
    root.visible = false
    const L = this.rocketLen, r = this.bodyR
    // exhaust plume: a hot outer cone and a bright core, both tapering away from the nozzle (+x in the drawing = towards the tail)
    const cone = (rad: number, len: number): THREE.ConeGeometry => {
      const g = new THREE.ConeGeometry(rad, len, 20, 1, true)
      g.rotateZ(-Math.PI / 2); g.translate(len / 2, 0, 0)
      return g
    }
    const plumeOuter = new THREE.Mesh(cone(r * 0.85, 1), new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
    const plumeCore = new THREE.Mesh(cone(r * 0.5, 1), new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
    const plume = new THREE.Group()
    plume.add(plumeOuter, plumeCore)
    plume.visible = false
    anchor.add(plume)
    void L
    const mg = new THREE.BufferGeometry()
    mg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    const col = bi === 0 ? this.theme.accent : BRANCH_COLORS[bi % BRANCH_COLORS.length]
    const marker = new THREE.Points(mg, new THREE.PointsMaterial({ color: color(col), size: 11, sizeAttenuation: false, depthTest: false, transparent: true }))
    marker.frustumCulled = false; marker.renderOrder = 20; marker.visible = false
    this.stuff.add(root, marker)
    return { root, anchor, plume, plumeOuter, plumeCore, marker }
  }

  private buildPath(tr: FlightTracks['tracks'][number], bi: number): void {
    const pos = new Float32Array(tr.n * 3)
    for (let i = 0; i < tr.pos.length; i++) pos[i] = tr.pos[i]
    const attr = new THREE.BufferAttribute(pos, 3)
    const g = new THREE.BufferGeometry(), g2 = new THREE.BufferGeometry() // two draw ranges over the same vertices
    g.setAttribute('position', attr); g2.setAttribute('position', attr)
    const base = color(bi === 0 ? this.theme.accent : BRANCH_COLORS[bi % BRANCH_COLORS.length])
    const dim = color(this.css('--ink-3', '#5f6772'))
    const future = new THREE.Line(g, new THREE.LineBasicMaterial({ color: dim.clone().lerp(base, 0.25), transparent: true, opacity: 0.4 }))
    const flown = new THREE.Line(g2, new THREE.LineBasicMaterial({ color: base.clone() }))
    const headGeom = new THREE.BufferGeometry()
    headGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
    const head = new THREE.Line(headGeom, new THREE.LineBasicMaterial({ color: base.clone() }))
    for (const l of [future, flown, head]) l.frustumCulled = false
    flown.renderOrder = 3; head.renderOrder = 3
    this.stuff.add(future, flown, head)
    this.paths.push({ future, flown, head, headGeom })
  }

  private buildGround(input: FlightSceneInput): void {
    const { flight, imperial } = input
    const grid = gridPlan(flight.maxHorizontal, flight.maxAltitude, imperial)
    const c = grid.cell, n = grid.half * 2, e = c * n
    const lineC = color(this.css('--line-strong', '#c3c9d1')), axisC = color(this.css('--ink-3', '#5f6772'))
    const pts: number[] = [], axes: number[] = []
    for (let k = -n; k <= n; k++) {
      const arr = k === 0 ? axes : pts
      arr.push(-e, 0, k * c, e, 0, k * c, k * c, 0, -e, k * c, 0, e)
    }
    const mk = (a: number[], col: THREE.Color, op: number): THREE.LineSegments => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3))
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: op }))
      l.frustumCulled = false
      return l
    }
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(e * 6, e * 6), new THREE.MeshBasicMaterial({ color: color(this.css('--surface-2', '#e9ecf0')), transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }))
    fill.rotation.x = -Math.PI / 2; fill.position.y = -0.01; fill.renderOrder = -2
    this.stuff.add(fill, mk(pts, lineC, 0.85), mk(axes, axisC, 0.6))

    // launch pad: a plate with a ring and cross hairs, sized to the grid (never smaller than the rocket)
    const pr = Math.max(c * 0.09, this.rocketLen * 0.6, 0.4)
    const acc = color(this.theme.accent)
    const ring: number[] = []
    for (let k = 0; k < 48; k++) { const a0 = (k / 48) * Math.PI * 2, a1 = ((k + 1) / 48) * Math.PI * 2; ring.push(Math.cos(a0) * pr, 0.02, Math.sin(a0) * pr, Math.cos(a1) * pr, 0.02, Math.sin(a1) * pr) }
    ring.push(-pr * 1.5, 0.02, 0, pr * 1.5, 0.02, 0, 0, 0.02, -pr * 1.5, 0, 0.02, pr * 1.5)
    const pad = mk(ring, acc, 1)
    const plate = new THREE.Mesh(new THREE.CircleGeometry(pr, 32), new THREE.MeshBasicMaterial({ color: acc, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }))
    plate.rotation.x = -Math.PI / 2; plate.position.y = 0.015
    this.stuff.add(pad, plate)

    // altitude ruler: a pole above the pad with ticks at nice heights (labels are HTML, placed every frame)
    const k = imperial ? M_TO_FT : 1
    const top = Math.max(flight.maxAltitude * 1.04, 1)
    const step = niceStep(top * k / 5) / k
    const pole: number[] = [0, 0, 0, 0, top, 0]
    const tick = Math.max(c * 0.05, pr * 0.5)
    const ticks: number[] = []
    for (let a = step; a <= top + 1e-6; a += step) ticks.push(a)
    for (const a of ticks) pole.push(-tick, a, 0, tick, a, 0)
    this.stuff.add(mk(pole, axisC, 0.75))
    const unit = imperial ? 'ft' : 'm'
    for (const a of ticks) {
      const el = document.createElement('div')
      el.className = 'fv-lbl'
      const v = a * k
      el.textContent = `${Number.isInteger(Math.round(v * 100) / 100) ? Math.round(v) : v.toFixed(1)} ${unit}`
      this.host.appendChild(el)
      this.altLabels.push({ el, y: a })
    }
    this.dropGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
    const dm = this.drop.material as THREE.LineDashedMaterial
    dm.dashSize = Math.max(c * 0.03, 0.3); dm.gapSize = dm.dashSize
  }

  // ------------------------------------------------------------------ per frame
  setOptions(o: Partial<ViewOptions>): void { this.opts = { ...this.opts, ...o }; this.setTime(this.time) }
  setFocusBranch(i: number): void { this.focusBranch = i; this.setTime(this.time) }

  setTime(t: number): void {
    this.time = t
    const inp = this.input
    if (!inp || this.disposed) return
    const { flight, stages, plan } = inp
    const owners = stageOwners(stages, plan, t)
    const key = [...owners].map(([s, b]) => s + ':' + b).join('|')
    if (key !== this.ownerKey) {
      this.ownerKey = key
      const fallbackOwner = stages.length ? -1 : 0
      for (const [sid, g] of this.stageGroups) {
        const b = owners.get(sid) ?? fallbackOwner
        if (b >= 0 && this.rockets[b]) { if (g.parent !== this.rockets[b].anchor) this.rockets[b].anchor.add(g) } else g.removeFromParent()
      }
    }
    flight.tracks.forEach((tr, bi) => {
      const ro = this.rockets[bi], po = this.paths[bi]
      if (!ro || !po) return
      const owned = [...owners.values()].includes(bi) || (!stages.length && bi === 0)
      const born = bi === 0 || t >= tr.birth
      const visible = owned && born
      ro.root.visible = visible
      po.future.visible = po.flown.visible = po.head.visible = this.opts.path && born && Number.isFinite(tr.birth)
      const tt = Math.min(t, tr.t[tr.n - 1])
      const pose = poseAt(tr, tt)
      ro.root.position.set(...pose.pos)
      ro.root.quaternion.set(...pose.quat)
      const anchorX = Number.isFinite(pose.anchor) ? pose.anchor : this.rocketLen * 0.6
      ro.anchor.position.set(-anchorX, 0, 0)
      // path: the part flown so far is bright, the rest dim
      const s = locate(tr.t, tt)
      const start = bi === 0 ? 0 : Math.min(tr.n - 1, Math.max(0, locate(tr.t, tr.birth).i))
      const k = Math.min(tr.n - 1, s.i + 1)
      po.future.geometry.setDrawRange(start, Math.max(0, tr.n - start))
      po.flown.geometry.setDrawRange(start, Math.max(0, k - start))
      const hp = po.headGeom.getAttribute('position') as THREE.BufferAttribute
      hp.setXYZ(0, tr.pos[3 * s.i], tr.pos[3 * s.i + 1], tr.pos[3 * s.i + 2]); hp.setXYZ(1, pose.pos[0], pose.pos[1], pose.pos[2]); hp.needsUpdate = true
      const mp = ro.marker.geometry.getAttribute('position') as THREE.BufferAttribute
      mp.setXYZ(0, pose.pos[0], pose.pos[1], pose.pos[2]); mp.needsUpdate = true
      ro.marker.visible = visible
      // exhaust while a motor burns
      const level = this.opts.plume && visible ? plumeLevel(seriesAt(tr, 'thrust', tt), this.maxThrust[bi] ?? 0) : 0
      ro.plume.visible = level > 0
      if (level > 0) {
        let aft = 0
        for (const [sid, b] of owners) if (b === bi) aft = Math.max(aft, this.stageMaxX.get(sid) ?? 0)
        if (!aft) aft = this.rocketLen
        const flick = 0.9 + 0.1 * Math.sin(t * 61 + bi) + 0.05 * Math.sin(t * 23.7)
        const len = this.rocketLen * (0.35 + 1.25 * level) * flick
        ro.plume.position.set(aft, 0, 0)
        ro.plumeOuter.scale.set(len, 1, 1); ro.plumeCore.scale.set(len * 0.55, 1, 1)
      }
    })
    // the camera follows one stage (the sustainer until a booster has separated and is chosen)
    const fb = this.focusBranch < flight.tracks.length && (this.focusBranch === 0 || t >= flight.tracks[this.focusBranch].birth) ? this.focusBranch : 0
    const ftr = flight.tracks[fb]
    const fpose = poseAt(ftr, Math.min(t, ftr.t[ftr.n - 1]))
    this.focusPos.set(...fpose.pos)
    // ground drop line + velocity / wind arrows
    const dp = this.dropGeom.getAttribute('position') as THREE.BufferAttribute
    dp.setXYZ(0, fpose.pos[0], fpose.pos[1], fpose.pos[2]); dp.setXYZ(1, fpose.pos[0], 0, fpose.pos[2]); dp.needsUpdate = true
    this.drop.computeLineDistances()
    this.drop.visible = this.opts.path && fpose.pos[1] > 0.5
    const sp = Math.hypot(...fpose.vel)
    this.arrowV.visible = this.opts.velocity && sp > 0.5
    if (this.arrowV.visible) { this.arrowV.position.set(...fpose.pos); this.arrowV.setDirection(new THREE.Vector3(...fpose.vel).normalize()) }
    const wv = seriesAt(ftr, 'wind_velocity', Math.min(t, ftr.t[ftr.n - 1])), wd = seriesAt(ftr, 'wind_direction', Math.min(t, ftr.t[ftr.n - 1]))
    this.arrowW.visible = this.opts.wind && Number.isFinite(wv) && Number.isFinite(wd) && wv > 0.05
    if (this.arrowW.visible) {
      const b = windBlowVector(wd)
      const grid = gridPlan(flight.maxHorizontal, flight.maxAltitude, inp.imperial)
      this.arrowW.position.set(-b[2] * grid.cell * 0.9, 0.03, b[0] * grid.cell * 0.9) // beside the pad, so the flight path does not hide it
      this.arrowW.setDirection(new THREE.Vector3(b[0], b[1], b[2]))
      const len = grid.cell * Math.min(2, 0.6 + wv / 8)
      this.arrowW.setLength(len, len * 0.28, len * 0.14)
    }
    this.request()
  }

  /** Scale the arrows and the far-away marker with the camera so they stay readable at any zoom. */
  private updateOverlays(dist: number): void {
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360)
    const rocketPx = (this.rocketLen / (2 * tanHalf * Math.max(dist, 1e-3))) * this.h
    for (const ro of this.rockets) ro.marker.visible = ro.root.visible && rocketPx < 26
    if (this.arrowV.visible) { const l = Math.max(dist * 0.09, this.rocketLen * 0.9); this.arrowV.setLength(l, l * 0.22, l * 0.1) }
  }

  private placeLabels(): void {
    let lastY = -1e9
    const v = new THREE.Vector3()
    for (const l of this.altLabels) {
      v.set(0, l.y, 0).project(this.camera)
      const px = ((v.x + 1) / 2) * this.w, py = ((1 - v.y) / 2) * this.h
      const ok = v.z < 1 && px > 0 && px < this.w && py > 0 && py < this.h && Math.abs(py - lastY) > 16
      l.el.style.opacity = ok ? '1' : '0'
      if (ok) { l.el.style.transform = `translate(${Math.round(px + 8)}px, ${Math.round(py)}px) translateY(-50%)`; lastY = py }
    }
  }

  // ------------------------------------------------------------------ camera
  /** The toolbar, the readout panel and the hint float over the canvas: keep the subject in the part of the picture that stays visible. */
  private applyInsets(): void {
    const hr = this.host.getBoundingClientRect()
    const edge = (sel: string): DOMRect | null => { const e = this.host.querySelector(sel); return e ? e.getBoundingClientRect() : null }
    const ro = edge('.viz-readout'), bar = edge('.viz-bar')
    const right = ro && ro.width > 0 && ro.left > hr.left + hr.width * 0.4 ? Math.max(0, hr.right - ro.left + 4) : 0
    const top = bar && bar.width > 0 ? Math.max(0, bar.bottom - hr.top + 8) : 0
    this.inset = { top, right, bottom: 26, left: 0 }
    const { w, h } = this
    if (right || top || this.inset.bottom) this.camera.setViewOffset(w, h, (right - this.inset.left) / 2, (this.inset.bottom - top) / 2, w, h)
    else this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
  }

  private bounds(): { c: THREE.Vector3; min: V3; max: V3 } {
    const b = this.input!.flight.bounds
    const min: V3 = [...b.min], max: V3 = [...b.max]
    for (let k = 0; k < 3; k++) {
      const need = Math.max(5, 0.08 * Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]))
      const grow = need - (max[k] - min[k])
      if (grow > 0) { min[k] -= grow / 2; max[k] += grow / 2 }
    }
    return { c: new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2), min, max }
  }

  setMode(mode: CameraMode, animate = true): void {
    this.mode = mode
    if (!this.input || this.w < 2) { this.request(); return }
    const bb = this.bounds()
    const bounds = { min: bb.min, max: bb.max }
    this.applyInsets()
    const visW = Math.max(40, this.w - this.inset.left - this.inset.right), visH = Math.max(40, this.h - this.inset.top - this.inset.bottom)
    const aspect = visW / visH
    // fit into the visible part: the usable height is a fraction of the full one, so the effective field of view is narrower
    const fov = (2 * Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * (visH / Math.max(this.h, 1))) * 180) / Math.PI
    let dir: V3, up: V3 = [0, 1, 0], target = bb.c.clone(), dist: number
    this.controls.enableRotate = true
    if (mode === 'follow') {
      dir = [0.6, 0.26, 0.76]
      target = this.focusPos.clone()
      dist = Math.max(this.rocketLen * 3.4, 0.4)
      this.controls.minDistance = Math.max(this.rocketLen * 0.5, 0.05); this.controls.maxDistance = Math.max(this.extent * 3, 50)
    } else {
      if (mode === 'orbit') dir = [0.78, 0.4, 1.0]
      else if (mode === 'top') { dir = [0, 1, 0.0006]; this.controls.enableRotate = false }
      else {
        // side view: look at the flight from the side (perpendicular to the drift), so altitude and downrange both show
        const tr = this.input.flight.tracks[0]
        const dx = tr.pos[3 * (tr.n - 1)], dz = tr.pos[3 * (tr.n - 1) + 2]
        const h = Math.hypot(dx, dz)
        dir = h > 1 ? [-dz / h, 0, dx / h] : [0, 0, 1]
      }
      const n = Math.hypot(dir[0], dir[1], dir[2]); dir = [dir[0] / n, dir[1] / n, dir[2] / n]
      dist = fitDistance(bounds, dir, up, fov, aspect, 1.1)
      this.controls.minDistance = 1; this.controls.maxDistance = Math.max(dist * 6, 100)
    }
    const dv = new THREE.Vector3(...dir).normalize()
    const p1 = target.clone().addScaledVector(dv, dist)
    this.camera.up.set(...up)
    if (animate && mode !== 'follow') this.tween = { t0: performance.now(), dur: 380, p0: this.camera.position.clone(), t0v: this.controls.target.clone(), p1, t1: target }
    else { this.camera.position.copy(p1); this.controls.target.copy(target); this.tween = null }
    this.request()
  }
  getMode(): CameraMode { return this.mode }

  dispose(): void {
    this.disposed = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.ro.disconnect(); this.mo.disconnect()
    this.cleanups.forEach((f) => f())
    this.controls.dispose()
    this.clear()
    this.renderer.dispose()
    try { this.renderer.forceContextLoss() } catch { /* already gone */ }
    this.canvas.remove()
  }
}
