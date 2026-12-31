import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Summary, TreeNode } from '@shared/types'
import { buildScene3D, boundsCenter, fitDistance, PRESETS, type PresetName, type Scene3D, type Part3D, type V3, fin } from '@/lib/scene3d'
import { paletteDrag } from '@/lib/dnd'
import { flatten } from '@/lib/scene'
import { Icon } from './Icon'

export interface Rocket3DProps {
  tree: TreeNode
  summary: Summary
  /** Highlighted components (the last one is the primary selection). */
  selectedIds: string[]
  /** Click on a part (id) or on empty space (null). mode: plain click = replace, Ctrl/Cmd = toggle, Shift = add. */
  onPick: (id: string | null, mode: 'replace' | 'toggle' | 'add') => void
  /** Something from the parts palette / motor list was dropped on a part (id) or on empty space (null). The parent decides what to do with it (see lib/dnd.ts). */
  onDropOn: (targetId: string | null) => void
}

// ============================================================================ theme

interface Theme { body: string; line: string; fin: string; int: string; accent: string; dark: boolean }

function readTheme(el: HTMLElement): Theme {
  const cs = getComputedStyle(el)
  const v = (n: string, fb: string): string => cs.getPropertyValue(n).trim() || fb
  return {
    body: v('--rk-body', '#fefefd'), line: v('--rk-body-line', '#1f2024'), fin: v('--rk-fin', '#e7e4dd'), int: v('--rk-int', '#8a8d95'), accent: v('--accent', '#d24b1f'),
    dark: window.matchMedia('(prefers-color-scheme: dark)').matches
  }
}
function color(css: string, fb = '#888888'): THREE.Color {
  const c = new THREE.Color()
  try { c.set(css) } catch { c.set(fb) }
  return c
}

// ============================================================================ geometry builders

const SEG = 48

/** Surface of revolution around the x axis with analytic (smooth) normals. */
function revolveGeometry(profile: [number, number][]): THREE.BufferGeometry {
  const n = profile.length
  const pos = new Float32Array(n * (SEG + 1) * 3)
  const nor = new Float32Array(n * (SEG + 1) * 3)
  for (let i = 0; i < n; i++) {
    const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)]
    const dx = b[0] - a[0], dr = b[1] - a[1]
    const l = Math.hypot(dx, dr) || 1
    const nx = -dr / l, nr = dx / l
    for (let k = 0; k <= SEG; k++) {
      const phi = (k / SEG) * Math.PI * 2
      const c = Math.cos(phi), s = Math.sin(phi)
      const o = (i * (SEG + 1) + k) * 3
      pos[o] = profile[i][0]; pos[o + 1] = profile[i][1] * c; pos[o + 2] = profile[i][1] * s
      nor[o] = nx; nor[o + 1] = nr * c; nor[o + 2] = nr * s
    }
  }
  const idx: number[] = []
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < SEG; k++) {
      const A = i * (SEG + 1) + k, B = A + 1, C = (i + 1) * (SEG + 1) + k, D = C + 1
      idx.push(A, B, C, B, D, C)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setIndex(idx)
  g.computeBoundingSphere()
  return g
}

function finGeometry(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)))
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 })
  g.translate(0, 0, -thickness / 2)
  return g
}

/** Flat annulus in the y-z plane at x, facing +x (the visible end face of a wall). */
function ringGeometry(inner: number, outer: number, x: number, segments = SEG): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(inner, outer, segments, 1)
  g.rotateY(Math.PI / 2)
  g.translate(x, 0, 0)
  return g
}

function cylinderGeometry(radius: number, length: number, hollow: boolean, inner = 0): THREE.BufferGeometry {
  if (inner > 0 && inner < radius) {
    // a real tube: outer wall, bore, and an annular end face at each end so the wall thickness shows
    const o = new THREE.CylinderGeometry(radius, radius, length, 32, 1, true); o.rotateZ(-Math.PI / 2)
    const b = new THREE.CylinderGeometry(inner, inner, length, 32, 1, true); b.rotateZ(-Math.PI / 2)
    return mergeGeometries([o, b, ringGeometry(inner, radius, -length / 2, 32), ringGeometry(inner, radius, length / 2, 32)], false) ?? o
  }
  const g = new THREE.CylinderGeometry(radius, radius, length, 32, 1, hollow)
  g.rotateZ(-Math.PI / 2) // axis Y -> +X
  return g
}

/** Rings + generators, used to draw the shell of a see-through body. */
function wireGeometry(profile: [number, number][]): THREE.BufferGeometry {
  const pts: number[] = []
  const ring = (x: number, r: number): void => {
    if (r <= 0) return
    for (let k = 0; k < 40; k++) {
      const a0 = (k / 40) * Math.PI * 2, a1 = ((k + 1) / 40) * Math.PI * 2
      pts.push(x, r * Math.cos(a0), r * Math.sin(a0), x, r * Math.cos(a1), r * Math.sin(a1))
    }
  }
  const first = profile[0], last = profile[profile.length - 1]
  ring(first[0], first[1]); ring(last[0], last[1])
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
    for (let i = 0; i < profile.length - 1; i++) pts.push(profile[i][0], profile[i][1] * c, profile[i][1] * s, profile[i + 1][0], profile[i + 1][1] * c, profile[i + 1][1] * s)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return g
}

// ============================================================================ the three.js view

type State = 0 | 1 | 2 | 3 // none, hover, selected, primary
interface Entry {
  mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial
  base: THREE.Color
  baseOpacity: number
  hull?: { mat: THREE.MeshBasicMaterial; thick: { value: number } }
  lines: THREE.LineBasicMaterial[]
  lineBase: THREE.Color
}
interface BuildOpts { internals: boolean; markers: boolean; names: Map<string, string>; colors: Map<string, string> }
interface Labels { cg: HTMLElement; cp: HTMLElement; tip: HTMLElement }

const MIX: Record<State, number> = { 0: 0, 1: 0.4, 2: 0.6, 3: 0.78 }

class View3D {
  readonly canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100)
  private controls: OrbitControls
  private content = new THREE.Group()
  private markerGroup = new THREE.Group()
  private pickables: THREE.Object3D[] = []
  private entries = new Map<string, Entry[]>()
  private raycaster = new THREE.Raycaster()
  private theme: Theme
  private last: { scene: Scene3D; summary: Summary; opts: BuildOpts } | null = null
  private selected: string[] = []
  private hover: string | null = null
  private raf = 0
  private tween: { t0: number; dur: number; p0: THREE.Vector3; t0v: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 } | null = null
  private pendingFit = true
  private disposed = false
  private w = 0
  private h = 0
  private ro: ResizeObserver
  private mq: MediaQueryList
  private mo: MutationObserver
  private markerWorld: { cg: THREE.Vector3; cp: THREE.Vector3; r: number } | null = null
  private down: { x: number; y: number; button: number } | null = null
  private hoverReq: { x: number; y: number } | null = null
  private cleanups: (() => void)[] = []

  constructor(private host: HTMLElement, private labels: Labels, private cb: { pick: (id: string | null, mode: 'replace' | 'toggle' | 'add') => void; lost: (lost: boolean) => void; hoverCursor: (c: string) => void }) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.canvas = this.renderer.domElement
    this.canvas.className = 'v3d-canvas'
    this.canvas.style.touchAction = 'none'
    host.prepend(this.canvas)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x000000, 0)
    this.theme = readTheme(host)

    // lights live on the camera, so the shading is the same from every side (key / fill / rim + soft sky)
    this.scene.add(this.camera)
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f9c, 1.15)
    this.camera.add(hemi)
    const key = new THREE.DirectionalLight(0xffffff, 2.3); key.position.set(-3, 4, 5)
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.8); fill.position.set(5, -1.5, 3)
    const rim = new THREE.DirectionalLight(0xffffff, 1.1); rim.position.set(1, 3, -6)
    for (const l of [key, fill, rim]) { this.camera.add(l); l.target.position.set(0, 0, -10); this.camera.add(l.target) }
    this.scene.add(this.content, this.markerGroup)

    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.14
    this.controls.screenSpacePanning = true
    this.controls.zoomToCursor = true
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
    this.controls.addEventListener('change', () => this.request())

    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, el: HTMLElement = this.canvas): void => {
      el.addEventListener(t, f as EventListener); this.cleanups.push(() => el.removeEventListener(t, f as EventListener))
    }
    on('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY, button: e.button }; this.tween = null; this.cb.hoverCursor('grabbing') })
    on('pointermove', (e) => {
      if (e.buttons) return
      this.hoverReq = { x: e.clientX, y: e.clientY }; this.request()
    })
    on('pointerup', (e) => {
      const d = this.down; this.down = null
      this.cb.hoverCursor('')
      if (!d || d.button !== 0) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
      const hit = this.pickAt(e.clientX, e.clientY)
      this.cb.pick(hit?.id ?? null, e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'add' : 'replace')
    })
    on('pointerleave', () => { if (!this.down) { this.hoverReq = null; this.setHover(null) } })
    on('dblclick', () => this.preset('iso'))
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
    if (this.hoverReq && !this.down) { const r = this.hoverReq; this.hoverReq = null; this.hoverAt(r.x, r.y) }
    if (this.tween) {
      const t = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur)
      const e = 1 - Math.pow(1 - t, 3)
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e)
      this.controls.target.lerpVectors(this.tween.t0v, this.tween.t1, e)
      if (t >= 1) this.tween = null; else this.request()
    }
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.placeLabels()
  }

  private resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight
    if (w === this.w && h === this.h) return
    this.w = w; this.h = h
    if (w < 2 || h < 2) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.pendingFit && this.last && !this.last.scene.empty) { this.preset('iso', false); this.pendingFit = false }
    this.request()
  }

  // ------------------------------------------------------------------ camera
  preset(name: PresetName, animate = true): void {
    const sc = this.last?.scene
    if (!sc || sc.empty) return
    const p = PRESETS[name]
    const centre = boundsCenter(sc.bounds)
    const d = fitDistance(sc.bounds, p.dir, p.up, this.camera.fov, this.camera.aspect || 1, 1.1, sc.maxR)
    const dir = new THREE.Vector3(...p.dir).normalize()
    const tgt = new THREE.Vector3(...centre)
    const pos = tgt.clone().addScaledVector(dir, d)
    this.camera.up.set(...p.up)
    if (animate) this.tween = { t0: performance.now(), dur: 320, p0: this.camera.position.clone(), t0v: this.controls.target.clone(), p1: pos, t1: tgt }
    else { this.camera.position.copy(pos); this.controls.target.copy(tgt); this.tween = null }
    this.request()
  }
  fit(): void { this.preset('iso') }

  // ------------------------------------------------------------------ picking
  private ndc(clientX: number, clientY: number): THREE.Vector2 | null {
    const r = this.canvas.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return null
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1))
  }
  pickAt(clientX: number, clientY: number): { id: string; internal: boolean } | null {
    const p = this.ndc(clientX, clientY)
    if (!p || !this.pickables.length) return null
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(p, this.camera)
    let hits: THREE.Intersection[] = []
    try { hits = this.raycaster.intersectObjects(this.pickables, false) } catch { return null }
    // x-ray: while internals are shown they win over the (see-through) shell in front of them
    const h = hits.find((i) => i.object.userData.internal) ?? hits[0]
    return h ? { id: h.object.userData.id as string, internal: !!h.object.userData.internal } : null
  }
  hoverAt(clientX: number, clientY: number): string | null {
    const hit = this.pickAt(clientX, clientY)
    this.setHover(hit?.id ?? null)
    this.cb.hoverCursor(hit ? 'pointer' : '')
    const tip = this.labels.tip
    if (hit && this.last) {
      const r = this.host.getBoundingClientRect()
      tip.textContent = this.last.opts.names.get(hit.id) ?? ''
      let tx = clientX - r.left + 14
      if (tx + tip.offsetWidth > r.width - 6) tx = Math.max(6, clientX - r.left - 14 - tip.offsetWidth)
      tip.style.transform = `translate(${Math.round(tx)}px, ${Math.round(clientY - r.top + 16)}px)`
      tip.style.opacity = '1'
    } else tip.style.opacity = '0'
    return hit?.id ?? null
  }
  setHover(id: string | null): void {
    if (id === this.hover) return
    const prev = this.hover
    this.hover = id
    if (prev) this.applyState(prev)
    if (id) this.applyState(id)
    if (!id) this.labels.tip.style.opacity = '0'
    this.request()
  }
  setSelection(ids: string[]): void {
    const prev = this.selected
    this.selected = ids
    for (const id of new Set([...prev, ...ids])) this.applyState(id)
    this.request()
  }

  private stateOf(id: string): State {
    const i = this.selected.lastIndexOf(id)
    if (i >= 0) return i === this.selected.length - 1 ? 3 : 2
    return this.hover === id ? 1 : 0
  }
  private applyState(id: string): void {
    const es = this.entries.get(id)
    if (!es) return
    const s = this.stateOf(id)
    const accent = color(this.theme.accent)
    const line = color(this.theme.line)
    for (const e of es) {
      const m = MIX[s]
      e.mat.color.copy(e.base).lerp(accent, m)
      if ('emissive' in e.mat) { e.mat.emissive.copy(accent).multiplyScalar(m * 0.28) }
      if (e.baseOpacity < 1) e.mat.opacity = Math.min(1, e.baseOpacity + (s ? 0.28 : 0))
      if (e.hull) { e.hull.mat.color.copy(s ? accent : line); e.hull.thick.value = s >= 2 ? 0.0034 : s === 1 ? 0.0028 : 0.0017 }
      for (const lm of e.lines) lm.color.copy(e.lineBase).lerp(accent, s ? 0.85 : 0)
    }
  }

  // ------------------------------------------------------------------ scene building
  private clear(): void {
    const dispose = (o: THREE.Object3D): void => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mat = m.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose()
    }
    for (const g of [this.content, this.markerGroup]) {
      g.traverse(dispose)
      g.clear()
    }
    this.pickables = []
    this.entries.clear()
    this.markerWorld = null
  }

  private retheme(): void {
    if (this.disposed) return
    this.theme = readTheme(this.host)
    if (this.last) this.setScene(this.last.scene, this.last.summary, this.last.opts)
  }

  setScene(sc: Scene3D, summary: Summary, opts: BuildOpts): void {
    this.theme = readTheme(this.host)
    this.last = { scene: sc, summary, opts }
    this.clear()
    const th = this.theme
    const ghost = opts.internals
    const bodyC = color(th.body), finC = color(th.fin), intC = color(th.int), lineC = color(th.line)

    const addEntry = (id: string, e: Entry): void => { const a = this.entries.get(id); if (a) a.push(e); else this.entries.set(id, [e]) }
    const mkMesh = (part: Part3D, geom: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial, internal: boolean): THREE.Mesh => {
      const m = new THREE.Mesh(geom, mat)
      m.userData = { id: part.id, internal }
      this.content.add(m)
      this.pickables.push(m)
      return m
    }
    const mkEdges = (geom: THREE.BufferGeometry, parent: THREE.Object3D, c: THREE.Color, opacity = 1): THREE.LineBasicMaterial => {
      const lm = new THREE.LineBasicMaterial({ color: c.clone(), transparent: opacity < 1, opacity })
      parent.add(new THREE.LineSegments(new THREE.EdgesGeometry(geom, 28), lm))
      return lm
    }

    for (const part of sc.parts) {
      const own = opts.colors.get(part.id)
      try {
        if (part.kind === 'revolve') {
          const geom = revolveGeometry(part.profile)
          const mat = new THREE.MeshStandardMaterial({ color: (own ? color(own) : bodyC).clone(), roughness: 0.5, metalness: 0.04, side: THREE.DoubleSide, transparent: ghost, opacity: ghost ? 0.2 : 1, depthWrite: !ghost })
          const mesh = mkMesh(part, geom, mat, false)
          mesh.position.set(0, part.cy, part.cz)
          mesh.renderOrder = ghost ? 1 : 0
          if (part.wall > 0.00005) {
            // wall thickness: the bore, plus an annular face at every open end (nose tips close to a point, so get none)
            const prof = part.profile
            const innerProf = prof.map(([x, r]) => [x, Math.max(0, r - part.wall)] as [number, number])
            const shell = new THREE.Mesh(revolveGeometry(innerProf), mat); shell.renderOrder = mesh.renderOrder; mesh.add(shell)
            for (const i of [0, prof.length - 1]) {
              const ro = prof[i][1], ri = innerProf[i][1]
              if (ro - ri > 1e-6 && ro > 1e-6) { const ring = new THREE.Mesh(ringGeometry(ri, ro, prof[i][0]), mat); ring.renderOrder = mesh.renderOrder; mesh.add(ring) }
            }
          }
          const entry: Entry = { mat, base: (own ? color(own) : bodyC).clone(), baseOpacity: ghost ? 0.2 : 1, lines: [], lineBase: lineC.clone() }
          if (ghost) {
            const wg = wireGeometry(part.profile)
            const lm = new THREE.LineBasicMaterial({ color: lineC.clone(), transparent: true, opacity: 0.45 })
            const wl = new THREE.LineSegments(wg, lm)
            wl.renderOrder = 1
            mesh.add(wl)
            entry.lines.push(lm)
          } else {
            const thick = { value: 0.0017 }
            const hm = new THREE.MeshBasicMaterial({ color: lineC.clone(), side: THREE.BackSide })
            hm.onBeforeCompile = (shader) => {
              shader.uniforms.uThick = thick
              shader.vertexShader = 'uniform float uThick;\n' + shader.vertexShader.replace('#include <begin_vertex>', 'vec4 oMv = modelViewMatrix * vec4(position, 1.0);\nvec3 transformed = position + normalize(normal) * (-oMv.z) * uThick;')
            }
            const hull = new THREE.Mesh(geom, hm)
            mesh.add(hull)
            entry.hull = { mat: hm, thick }
          }
          addEntry(part.id, entry)
        } else if (part.kind === 'fin') {
          const geom = finGeometry(part.outline, part.thickness)
          const mat = new THREE.MeshStandardMaterial({ color: (own ? color(own) : finC).clone(), roughness: 0.6, metalness: 0.02 })
          const mesh = mkMesh(part, geom, mat, false)
          mesh.position.set(0, part.cy, part.cz)
          mesh.rotation.x = part.angle
          const lm = mkEdges(geom, mesh, lineC)
          addEntry(part.id, { mat, base: (own ? color(own) : finC).clone(), baseOpacity: 1, lines: [lm], lineBase: lineC.clone() })
        } else if (part.kind === 'cylinder') {
          const internal = part.role === 'internal'
          if (internal && !opts.internals) continue
          const geom = cylinderGeometry(part.radius, part.length, part.hollow, part.inner)
          const baseC = own ? color(own) : internal ? intC : finC
          const op = internal ? 0.38 : 1
          const mat = new THREE.MeshLambertMaterial({ color: baseC.clone(), side: THREE.DoubleSide, transparent: internal, opacity: op, depthWrite: !internal })
          const mesh = mkMesh(part, geom, mat, internal)
          mesh.position.set(part.x0 + part.length / 2, part.cy, part.cz)
          mesh.renderOrder = internal ? 2 : 0
          const lm = mkEdges(geom, mesh, internal ? intC : lineC, internal ? 0.9 : 1)
          addEntry(part.id, { mat, base: baseC.clone(), baseOpacity: op, lines: [lm], lineBase: (internal ? intC : lineC).clone() })
        } else if (part.kind === 'post') {
          const geom = new THREE.CylinderGeometry(part.radius, part.radius, part.height, 20)
          const mat = new THREE.MeshStandardMaterial({ color: (own ? color(own) : finC).clone(), roughness: 0.5, metalness: 0.1 })
          const mesh = mkMesh(part, geom, mat, false)
          mesh.rotation.x = part.angle
          mesh.position.set(part.x, part.cy + (part.height / 2) * Math.cos(part.angle), part.cz + (part.height / 2) * Math.sin(part.angle))
          const lm = mkEdges(geom, mesh, lineC)
          addEntry(part.id, { mat, base: (own ? color(own) : finC).clone(), baseOpacity: 1, lines: [lm], lineBase: lineC.clone() })
        }
      } catch (err) {
        console.warn('3D: skipped a part', part.id, err)
      }
    }

    this.buildMarkers(sc, summary, opts)
    // camera limits follow the size of the rocket
    const size = Math.max(sc.length, sc.maxR * 2, 0.02)
    this.camera.near = size * 0.01; this.camera.far = size * 60
    this.camera.updateProjectionMatrix()
    this.controls.minDistance = size * 0.12; this.controls.maxDistance = size * 12
    for (const id of this.entries.keys()) this.applyState(id)

    if (!sc.empty && this.pendingFit && this.w > 1) { this.preset('iso', false); this.pendingFit = false }
    if (sc.empty) this.pendingFit = true
    this.request()
  }

  private buildMarkers(sc: Scene3D, summary: Summary, opts: BuildOpts): void {
    this.markerGroup.visible = opts.markers && !sc.empty
    const cgX = fin(summary.launchCgX), cpX = fin(summary.cpX)
    const showCp = isFinite(summary.cpX) && summary.cpX > 0
    const showCg = isFinite(summary.launchCgX) && summary.launchCgX > 0
    if (sc.empty || (!showCp && !showCg)) { this.markerWorld = null; return }
    const rm = Math.max(sc.maxR * 0.3, sc.length * 0.0055, 0.0025)
    const ring = Math.max(sc.maxR * 1.35, rm * 2)
    const th = this.theme
    const accent = color(th.accent)
    const ink = color(th.line)
    const ringOf = (x: number, c: THREE.Color, op: number): THREE.LineLoop => {
      const pts: THREE.Vector3[] = []
      for (let k = 0; k < 64; k++) pts.push(new THREE.Vector3(x, ring * Math.cos((k / 64) * Math.PI * 2), ring * Math.sin((k / 64) * Math.PI * 2)))
      const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: op, depthTest: false }))
      l.renderOrder = 8
      return l
    }
    const world = { cg: new THREE.Vector3(cgX, 0, 0), cp: new THREE.Vector3(cpX, 0, 0), r: rm }
    if (showCg) {
      // quartered sphere: octants alternate black / white
      const sg = new THREE.SphereGeometry(rm, 32, 24)
      const colors: number[] = []
      const p = sg.getAttribute('position')
      for (let i = 0; i < p.count; i++) {
        const q = Math.sign(p.getX(i) + 1e-9) * Math.sign(p.getY(i) + 1e-9) > 0
        colors.push(q ? 0.08 : 0.97, q ? 0.08 : 0.97, q ? 0.09 : 0.97)
      }
      sg.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      const sphere = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, depthTest: false }))
      sphere.position.copy(world.cg); sphere.renderOrder = 10
      const halo = new THREE.Mesh(new THREE.SphereGeometry(rm * 1.1, 24, 16), new THREE.MeshBasicMaterial({ color: ink, side: THREE.BackSide, depthTest: false }))
      halo.position.copy(world.cg); halo.renderOrder = 9
      this.markerGroup.add(halo, sphere, ringOf(cgX, ink, 0.55))
    }
    if (showCp) {
      const og = new THREE.OctahedronGeometry(rm * 1.2)
      og.scale(0.8, 1.3, 1.3)
      const dia = new THREE.Mesh(og, new THREE.MeshBasicMaterial({ color: accent, depthTest: false }))
      dia.position.copy(world.cp); dia.renderOrder = 10
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(og), new THREE.LineBasicMaterial({ color: color(th.dark ? '#14151a' : '#ffffff'), depthTest: false }))
      edge.position.copy(world.cp); edge.renderOrder = 11
      this.markerGroup.add(dia, edge, ringOf(cpX, accent, 0.7))
    }
    this.markerWorld = world
    this.labels.cg.style.display = showCg ? '' : 'none'
    this.labels.cp.style.display = showCp ? '' : 'none'
  }

  private placeLabels(): void {
    const { cg, cp } = this.labels
    const mw = this.markerWorld
    const visible = mw && this.markerGroup.visible
    if (!visible) { cg.style.opacity = '0'; cp.style.opacity = '0'; return }
    const place = (el: HTMLElement, p: THREE.Vector3, side: number): void => {
      const v = p.clone(); v.y += mw.r * 1.9
      v.project(this.camera)
      const behind = v.z > 1
      el.style.opacity = behind ? '0' : '1'
      el.style.transform = `translate(${Math.round(((v.x + 1) / 2) * this.w)}px, ${Math.round(((1 - v.y) / 2) * this.h)}px) translate(${side < 0 ? '-100%' : '0%'}, -100%) translateX(${side * 6}px)`
    }
    // keep the two labels from overlapping: the one that is further forward goes to the left
    const cgLeft = mw.cg.x <= mw.cp.x
    place(cg, mw.cg, cgLeft ? -1 : 1)
    place(cp, mw.cp, cgLeft ? 1 : -1)
  }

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

// ============================================================================ the component

const store = (k: string, v: boolean): void => { try { localStorage.setItem(k, v ? '1' : '0') } catch { /* private mode */ } }
const flag = (k: string, d: boolean): boolean => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1' } catch { return d } }

export function Rocket3D({ tree, summary, selectedIds, onPick, onDropOn }: Rocket3DProps): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const cgEl = useRef<HTMLDivElement>(null)
  const cpEl = useRef<HTMLDivElement>(null)
  const tipEl = useRef<HTMLDivElement>(null)
  const view = useRef<View3D | null>(null)
  const [internals, setInternals] = useState(() => flag('v3d.internals', false))
  const [markers, setMarkers] = useState(() => flag('v3d.markers', true))
  const [fatal, setFatal] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const [cursor, setCursor] = useState('')
  const scene = useMemo(() => buildScene3D(tree), [tree])
  const names = useMemo(() => new Map(flatten(tree).map((n) => [n.id, `${n.name} · ${n.typeLabel}`] as const)), [tree])
  const colors = useMemo(() => new Map(flatten(tree).flatMap((n) => { const c = n.properties.find((p) => p.name === 'color')?.value; return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? [[n.id, c] as const] : [] })), [tree])
  const cbs = useRef({ onPick, onDropOn })
  cbs.current = { onPick, onDropOn }

  // create / destroy the WebGL view
  useEffect(() => {
    const el = host.current
    if (!el || !cgEl.current || !cpEl.current || !tipEl.current) return
    let v: View3D | null = null
    try {
      v = new View3D(el, { cg: cgEl.current, cp: cpEl.current, tip: tipEl.current }, {
        pick: (id, mode) => cbs.current.onPick(id, mode),
        lost: setLost,
        hoverCursor: setCursor
      })
      view.current = v
      setFatal(null)
    } catch (e) {
      setFatal(e instanceof Error ? e.message : String(e))
    }
    return () => { v?.dispose(); if (view.current === v) view.current = null }
  }, [])

  // (re)build when the rocket or the toggles change
  useEffect(() => {
    view.current?.setScene(scene, summary, { internals, markers, names, colors })
    view.current?.setSelection(selectedIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, summary.launchCgX, summary.cpX, internals, markers, names, colors])
  useEffect(() => { view.current?.setSelection(selectedIds) }, [selectedIds])

  const dragOver = (e: DragEvent): void => {
    if (!paletteDrag.type || !view.current) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    view.current.hoverAt(e.clientX, e.clientY)
  }
  const dragLeave = (e: DragEvent): void => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
    view.current?.setHover(null)
  }
  const drop = (e: DragEvent): void => {
    if (!paletteDrag.type) return
    e.preventDefault()
    const id = view.current?.pickAt(e.clientX, e.clientY)?.id ?? null
    view.current?.setHover(null)
    cbs.current.onDropOn(id)
  }

  const preset = (p: PresetName): void => view.current?.preset(p)

  return (
    <div className="canvas v3d" ref={host} style={cursor ? { cursor } : undefined}
      onDragOver={dragOver} onDragEnter={dragOver} onDragLeave={dragLeave} onDrop={drop}>
      {scene.empty && !fatal ? (
        <div className="canvas-empty">
          <h3>Start with the body</h3>
          <p>Add a nose cone and a body tube, then fins and a motor mount.</p>
        </div>
      ) : null}
      {fatal || lost ? (
        <div className="canvas-empty v3d-msg" role="alert">
          <h3>{fatal ? '3D view unavailable' : '3D view paused'}</h3>
          <p>{fatal ? 'This computer could not start WebGL. Use the 2D side view instead.' : 'The graphics context was lost. It will come back on its own – or switch to the 2D view.'}</p>
        </div>
      ) : null}
      <div className="v3d-bar" role="toolbar" aria-label="3D view controls" onDoubleClick={(e) => e.stopPropagation()}>
        <button className="btn small" onClick={() => preset('iso')} title="Reset the view (or double-click the scene)"><Icon name="fit" size={13} /> Reset</button>
        <span className="v3d-sep" aria-hidden="true" />
        <button className="btn small" onClick={() => preset('side')} title="Look from the side">Side</button>
        <button className="btn small" onClick={() => preset('back')} title="Look from behind (down the axis)">Back</button>
        <button className="btn small" onClick={() => preset('iso')} title="Three-quarter view">Iso</button>
        <span className="v3d-sep" aria-hidden="true" />
        <button className="btn small v3d-toggle" aria-pressed={internals} onClick={() => { store('v3d.internals', !internals); setInternals(!internals) }} title="See through the airframe to the parts inside">Internals</button>
        <button className="btn small v3d-toggle" aria-pressed={markers} onClick={() => { store('v3d.markers', !markers); setMarkers(!markers) }} title="Centre of gravity and centre of pressure markers">CG / CP</button>
      </div>
      <div className="v3d-lbl cg" ref={cgEl}>CG</div>
      <div className="v3d-lbl cp" ref={cpEl}>CP</div>
      <div className="v3d-tip" ref={tipEl} role="presentation" />
      <div className="v3d-hint" aria-hidden="true">Drag to orbit · right-drag to pan · scroll to zoom</div>
    </div>
  )
}
