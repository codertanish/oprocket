// Shared three.js pieces of the rocket drawing: theme colours and the geometry builders (used by the Design-tab 3D view and the flight Visualizer).
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// ============================================================================ theme

export interface Theme { body: string; line: string; fin: string; int: string; accent: string; dark: boolean }

export function readTheme(el: HTMLElement): Theme {
  const cs = getComputedStyle(el)
  const v = (n: string, fb: string): string => cs.getPropertyValue(n).trim() || fb
  return {
    body: v('--rk-body', '#fefefd'), line: v('--rk-body-line', '#1f2024'), fin: v('--rk-fin', '#e7e4dd'), int: v('--rk-int', '#8a8d95'), accent: v('--accent', '#d24b1f'),
    dark: window.matchMedia('(prefers-color-scheme: dark)').matches
  }
}
export function color(css: string, fb = '#888888'): THREE.Color {
  const c = new THREE.Color()
  try { c.set(css) } catch { c.set(fb) }
  return c
}

// ============================================================================ geometry builders

export const SEG = 48

/** Surface of revolution around the x axis with analytic (smooth) normals. */
export function revolveGeometry(profile: [number, number][]): THREE.BufferGeometry {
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

export function finGeometry(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)))
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 })
  g.translate(0, 0, -thickness / 2)
  return g
}

/** Flat annulus in the y-z plane at x, facing +x (the visible end face of a wall). */
export function ringGeometry(inner: number, outer: number, x: number, segments = SEG): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(inner, outer, segments, 1)
  g.rotateY(Math.PI / 2)
  g.translate(x, 0, 0)
  return g
}

export function cylinderGeometry(radius: number, length: number, hollow: boolean, inner = 0): THREE.BufferGeometry {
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
export function wireGeometry(profile: [number, number][]): THREE.BufferGeometry {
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
