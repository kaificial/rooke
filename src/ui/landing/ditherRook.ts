/**
 * Fig. 01 on the home page: a rook rendered in 3D and printed in pure ink and
 * paper, lit by a light that follows the pointer.
 *
 * The rook is a signed distance field (a turned base, a tapered body, a hollow
 * crown with six crenels cut into it) standing on a floor. Its geometry never
 * changes, so it is ray-marched once into a small G-buffer: for every pixel,
 * what was hit, where, its surface normal and how occluded it is. Each frame
 * only the lighting is redone (diffuse, a soft shadow marched toward the light,
 * a highlight, sky and floor bounce) and the result is dithered with Atkinson
 * or Floyd–Steinberg error diffusion or the page's shared 4×4 Bayer matrix.
 *
 * The output follows Dither Kit's rules rather than pure 1-bit: each dot is the
 * one ink at an alpha set by the tone underneath it, and a dot the dither turns
 * off keeps a faint tint in shadow instead of leaving bare paper, so shading
 * reads as tone instead of speckle.
 */

import { BAYER4, OFF_TIER } from './ditherKit'

export type DitherKind = 'atkinson' | 'floyd' | 'bayer'

export interface LightReading {
  /** Light position, -1..1 across the figure, +y up. */
  x: number
  y: number
}

export interface DitherRook {
  setDither(kind: DitherKind): void
  /** Called whenever the light moves, for the readout under the figure. */
  onLight(listener: (light: LightReading) => void): void
  dispose(): void
}

const W = 200
const H = 210
/** Shadows are marched at half resolution and refreshed half at a time; see `updateShadows`. */
const SW = W / 2
const SH = H / 2
const INK = [11, 11, 11]
const PAPER = [242, 240, 234]
/** How dark an "off" dot in the deepest shadow gets, as a share of full ink. */
const OFF_TINT = 0.5 * OFF_TIER

// ---- The scene: units are roughly a rook's base radius of 0.6, y up ----

const CREST = 1.64 // top of the crown
const BOUND_R = 0.66 // a cylinder the whole rook fits in, to skip empty space
const BOUND_TOP = CREST + 0.02
const SECTOR = (Math.PI * 2) / 6

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** A solid of revolution between two heights: `r` is the distance from the axis. */
function cylinder(r: number, y: number, radius: number, y0: number, y1: number): number {
  const dx = r - radius
  const dy = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
}

/** A cone frustum, radius r0 at y0 to r1 at y1 (good enough as a distance near the surface). */
function frustum(r: number, y: number, r0: number, y0: number, r1: number, y1: number): number {
  const t = clamp01((y - y0) / (y1 - y0))
  const radius = r0 + (r1 - r0) * t
  const slope = (r1 - r0) / (y1 - y0)
  const dx = (r - radius) / Math.sqrt(1 + slope * slope)
  const dy = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
}

const torus = (r: number, y: number, major: number, yc: number, minor: number) => Math.hypot(r - major, y - yc) - minor

/** Polynomial smooth minimum: blends two shapes with a small fillet of size k. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

function rook(x: number, y: number, z: number): number {
  const r = Math.hypot(x, z)
  // The turned base: a rounded plinth, a step and a bead.
  let d = cylinder(r, y, 0.6, 0, 0.1) - 0.015
  d = smin(d, cylinder(r, y, 0.53, 0.1, 0.19) - 0.01, 0.03)
  d = smin(d, torus(r, y, 0.45, 0.22, 0.055), 0.03)
  // The body tapers up to a neck ring, then flares out into the crown.
  d = smin(d, frustum(r, y, 0.42, 0.22, 0.33, 1.12), 0.05)
  d = smin(d, torus(r, y, 0.345, 1.15, 0.04), 0.025)
  d = smin(d, frustum(r, y, 0.35, 1.16, 0.5, 1.3), 0.03)
  d = smin(d, cylinder(r, y, 0.5, 1.28, CREST) - 0.008, 0.02)
  // A groove turned into the body.
  d = Math.max(d, -torus(r, y, 0.4, 0.42, 0.018))
  // The crown is hollow...
  d = Math.max(d, -cylinder(r, y, 0.36, 1.46, 2))
  // ...with six crenels, one facing the viewer.
  if (y > 1.4) {
    let a = Math.atan2(z, x) - Math.PI / 2
    a = a - SECTOR * Math.round(a / SECTOR)
    const along = r * Math.cos(a) - 0.45
    const across = r * Math.sin(a)
    const bx = Math.abs(along) - 0.2
    const by = Math.abs(y - (CREST + 0.05)) - 0.2
    const bz = Math.abs(across) - 0.085
    const box = Math.min(Math.max(bx, by, bz), 0) + Math.hypot(Math.max(bx, 0), Math.max(by, 0), Math.max(bz, 0))
    d = Math.max(d, -box)
  }
  return d
}

/** Where a ray enters and leaves the bounding cylinder, or null if it misses. */
function boundSpan(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): [number, number] | null {
  let t0 = 0
  let t1 = Infinity
  // Side wall.
  const a = dx * dx + dz * dz
  const b = ox * dx + oz * dz
  const c = ox * ox + oz * oz - BOUND_R * BOUND_R
  if (a < 1e-9) {
    if (c > 0) return null
  } else {
    const disc = b * b - a * c
    if (disc < 0) return null
    const s = Math.sqrt(disc)
    t0 = Math.max(t0, (-b - s) / a)
    t1 = Math.min(t1, (-b + s) / a)
  }
  // Floor and lid.
  if (Math.abs(dy) < 1e-9) {
    if (oy < 0 || oy > BOUND_TOP) return null
  } else {
    const ta = (0 - oy) / dy
    const tb = (BOUND_TOP - oy) / dy
    t0 = Math.max(t0, Math.min(ta, tb))
    t1 = Math.min(t1, Math.max(ta, tb))
  }
  return t0 < t1 ? [t0, t1] : null
}

/** Soft shadow toward the light: 1 is fully lit, 0 fully blocked. */
function softShadow(ox: number, oy: number, oz: number, lx: number, ly: number, lz: number): number {
  const span = boundSpan(ox, oy, oz, lx, ly, lz)
  if (!span) return 1
  let t = Math.max(span[0], 0.02)
  let lit = 1
  for (let i = 0; i < 24 && t < span[1]; i++) {
    const h = rook(ox + lx * t, oy + ly * t, oz + lz * t)
    if (h < 0.0015) return 0
    lit = Math.min(lit, (9 * h) / t)
    t += Math.min(Math.max(h, 0.012), 0.12)
  }
  return clamp01(lit)
}

// ---- The camera ----
const EYE = [0, 1.45, 5.6]
const LOOK = [0, 0.8, 0]
const TAN_Y = Math.tan((11.5 * Math.PI) / 180)
const TAN_X = (TAN_Y * W) / H

/** Kinds of pixel in the G-buffer. */
const SKY = 0
const FLOOR = 1
const SOLID = 2

interface GBuffer {
  kind: Uint8Array
  px: Float32Array
  py: Float32Array
  pz: Float32Array
  nx: Float32Array
  ny: Float32Array
  nz: Float32Array
  ao: Float32Array
  /** For each pixel, the direction back to the eye (for highlights and the rim). */
  vx: Float32Array
  vy: Float32Array
  vz: Float32Array
}

/** Ray-marches the rook once. The geometry never moves, so this is the expensive part done up front. */
function buildGBuffer(): GBuffer {
  const n = W * H
  const g: GBuffer = {
    kind: new Uint8Array(n),
    px: new Float32Array(n), py: new Float32Array(n), pz: new Float32Array(n),
    nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n),
    ao: new Float32Array(n),
    vx: new Float32Array(n), vy: new Float32Array(n), vz: new Float32Array(n),
  }
  // Camera basis.
  let fx = LOOK[0] - EYE[0], fy = LOOK[1] - EYE[1], fz = LOOK[2] - EYE[2]
  const fl = Math.hypot(fx, fy, fz)
  fx /= fl; fy /= fl; fz /= fl
  // right = forward × up(0,1,0)
  let rx = -fz, rz = fx
  const rl = Math.hypot(rx, rz)
  rx /= rl; rz /= rl
  // up = right × forward
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy

  const [ex, ey, ez] = EYE
  for (let py = 0; py < H; py++) {
    const v = (1 - ((py + 0.5) / H) * 2) * TAN_Y
    for (let px = 0; px < W; px++) {
      const u = (((px + 0.5) / W) * 2 - 1) * TAN_X
      let dx = fx + rx * u + ux * v
      let dy = fy + uy * v
      let dz = fz + rz * u + uz * v
      const dl = Math.hypot(dx, dy, dz)
      dx /= dl; dy /= dl; dz /= dl
      const i = py * W + px
      g.vx[i] = -dx; g.vy[i] = -dy; g.vz[i] = -dz

      // The rook, if the ray passes through its bounding cylinder.
      const span = boundSpan(ex, ey, ez, dx, dy, dz)
      if (span) {
        let t = span[0]
        for (let s = 0; s < 96 && t < span[1]; s++) {
          const x = ex + dx * t, y = ey + dy * t, z = ez + dz * t
          const h = rook(x, y, z)
          if (h < 0.0008) {
            g.kind[i] = SOLID
            g.px[i] = x; g.py[i] = y; g.pz[i] = z
            // Normal from a tetrahedron of samples.
            const e = 0.0015
            const a = rook(x + e, y - e, z - e)
            const b = rook(x - e, y - e, z + e)
            const c = rook(x - e, y + e, z - e)
            const d = rook(x + e, y + e, z + e)
            let nx = a - b - c + d, ny = -a - b + c + d, nz = -a + b - c + d
            const nl = Math.hypot(nx, ny, nz) || 1
            nx /= nl; ny /= nl; nz /= nl
            g.nx[i] = nx; g.ny[i] = ny; g.nz[i] = nz
            // Ambient occlusion: how much nearby geometry crowds the normal.
            let occ = 0
            let w = 1
            for (let k = 1; k <= 5; k++) {
              const step = 0.03 * k
              occ += w * (step - rook(x + nx * step, y + ny * step, z + nz * step))
              w *= 0.6
            }
            // The floor occludes the base too.
            occ += Math.max(0, 0.12 - y) * 1.6 * (1 - ny)
            g.ao[i] = clamp01(1 - occ * 3.2)
            break
          }
          t += h * 0.9
        }
      }
      if (g.kind[i] === SOLID) continue

      // Otherwise the floor, if the ray points down.
      if (dy < 0) {
        const t = -ey / dy
        const x = ex + dx * t, z = ez + dz * t
        g.kind[i] = FLOOR
        g.px[i] = x; g.py[i] = 0; g.pz[i] = z
        g.nx[i] = 0; g.ny[i] = 1; g.nz[i] = 0
        // Contact darkening where the floor meets the plinth.
        const gap = Math.max(0, Math.hypot(x, z) - 0.6)
        g.ao[i] = clamp01(0.45 + gap * 3.5) * 0.5 + 0.5 * clamp01(gap * 9)
      }
    }
  }
  return g
}

/** Turns a buffer of 0..1 light into ink (0) or paper (1), in place. */
function dither(buffer: Float32Array, kind: DitherKind, fixed: Uint8Array): void {
  if (kind === 'bayer') {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        buffer[i] = buffer[i] > BAYER4[y & 3][x & 3] ? 1 : 0
      }
    }
    return
  }
  for (let y = 0; y < H; y++) {
    // Serpentine: alternate direction each row so the error doesn't streak one way.
    const ltr = (y & 1) === 0
    const dir = ltr ? 1 : -1
    for (let k = 0; k < W; k++) {
      const x = ltr ? k : W - 1 - k
      const i = y * W + x
      if (fixed[i]) continue
      const old = buffer[i]
      const out = old > 0.5 ? 1 : 0
      buffer[i] = out
      const err = old - out
      const push = (ox: number, oy: number, share: number) => {
        const nx = x + ox * dir
        const ny = y + oy
        // Empty paper never takes error, so no stray dots appear around the silhouette.
        if (nx >= 0 && nx < W && ny < H && !fixed[ny * W + nx]) buffer[ny * W + nx] += err * share
      }
      if (kind === 'floyd') {
        push(1, 0, 7 / 16)
        push(-1, 1, 3 / 16)
        push(0, 1, 5 / 16)
        push(1, 1, 1 / 16)
      } else {
        // Atkinson passes on only 6/8 of the error, which keeps highlights and shadows clean.
        const e = 1 / 8
        push(1, 0, e)
        push(2, 0, e)
        push(-1, 1, e)
        push(0, 1, e)
        push(1, 1, e)
        push(0, 2, e)
      }
    }
  }
}

export function mountDitherRook(canvas: HTMLCanvasElement, initialDither: DitherKind = 'atkinson'): DitherRook {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(W, H)
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const g = buildGBuffer()
  const lum = new Float32Array(W * H)
  /** The tone before dithering, which sets each dot's alpha. */
  const tone = new Float32Array(W * H)
  const fixed = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) fixed[i] = g.kind[i] === SKY ? 1 : 0
  // Fade the floor's shadow out before it reaches the sides of the canvas.
  const edgeFade = new Float32Array(W)
  for (let x = 0; x < W; x++) edgeFade[x] = clamp01(Math.min(x, W - 1 - x) / (W * 0.16))

  /** The shadow for one G-buffer pixel; surfaces turned away from the light are dark anyway. */
  const shadowAt = (i: number, lx: number, ly: number, lz: number): number => {
    const kind = g.kind[i]
    if (kind === SKY) return 1
    if (kind === FLOOR) return softShadow(g.px[i], 0.001, g.pz[i], lx, ly, lz)
    const nx = g.nx[i], ny = g.ny[i], nz = g.nz[i]
    if (nx * lx + ny * ly + nz * lz <= 0) return 0
    return softShadow(g.px[i] + nx * 0.004, g.py[i] + ny * 0.004, g.pz[i] + nz * 0.004, lx, ly, lz)
  }

  // Half-resolution shadows, each cell sampled at its top-left pixel. Every
  // frame refreshes one checkerboard half of the cells; the light eases
  // slowly enough that the other half, one frame old, is never visibly off.
  const halfShadow = new Float32Array(SW * SH).fill(1)
  let parity = 0
  const updateShadows = (lx: number, ly: number, lz: number, all: boolean) => {
    for (let cy = 0; cy < SH; cy++) {
      for (let cx = 0; cx < SW; cx++) {
        if (!all && ((cx + cy) & 1) !== parity) continue
        halfShadow[cy * SW + cx] = shadowAt(cy * 2 * W + cx * 2, lx, ly, lz)
      }
    }
    parity ^= 1
  }
  /** A pixel's shadow: its cell's, unless the cell's sample is a different kind of surface (an edge). */
  const shadowFor = (i: number, x: number, y: number, lx: number, ly: number, lz: number): number => {
    const rep = (y & ~1) * W + (x & ~1)
    if (g.kind[rep] === g.kind[i]) return halfShadow[(y >> 1) * SW + (x >> 1)]
    return shadowAt(i, lx, ly, lz)
  }
  let shadowsPrimed = false

  let ditherKind: DitherKind = initialDither
  // Light in figure space: x right, y up.
  const light = { x: -0.55, y: 0.45 }
  const target = { ...light }
  let pointerActive = false
  let lastPointer = 0
  let frame = 0
  let lightListener: ((light: LightReading) => void) | null = null

  const draw = () => {
    // The pointer picks the light's direction; it never goes below the floor.
    let lx = light.x * 1.1
    let ly = Math.max(0.18, 0.55 + light.y * 0.75)
    let lz = 0.85
    const ll = Math.hypot(lx, ly, lz)
    lx /= ll; ly /= ll; lz /= ll
    updateShadows(lx, ly, lz, !shadowsPrimed)
    shadowsPrimed = true

    for (let i = 0; i < W * H; i++) {
      const kind = g.kind[i]
      const px = i % W
      const py = (i - px) / W
      if (kind === SKY) {
        lum[i] = 1
        continue
      }
      const x = g.px[i], y = g.py[i], z = g.pz[i]
      const nx = g.nx[i], ny = g.ny[i], nz = g.nz[i]
      const ao = g.ao[i]
      const ndl = nx * lx + ny * ly + nz * lz

      if (kind === FLOOR) {
        // Paper floor: only the shadow and the contact darkening show, fading out with distance.
        const dist = Math.hypot(x, z)
        const shadow = shadowFor(i, px, py, lx, ly, lz)
        const fade = clamp01((dist - 0.8) / 1.1)
        let v = 1 - ((1 - shadow) * (0.42 + 0.3 * ly) + (1 - ao) * 0.55) * edgeFade[px]
        v = v + (1 - v) * fade
        lum[i] = v
        continue
      }

      const shadow = ndl > 0 ? shadowFor(i, px, py, lx, ly, lz) : 0
      const diffuse = Math.max(0, ndl) * shadow
      // A tight highlight halfway between the light and the eye.
      const vx = g.vx[i], vy = g.vy[i], vz = g.vz[i]
      let hx = lx + vx, hy = ly + vy, hz = lz + vz
      const hl = Math.hypot(hx, hy, hz)
      hx /= hl; hy /= hl; hz /= hl
      const spec = Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), 48) * shadow
      // Sky from above, light bounced off the paper floor from below, and a faint rim.
      const sky = 0.16 * (0.55 + 0.45 * ny) * ao
      const bounce = 0.1 * clamp01(-ny * 0.8 + 0.2) * ao * (1 - y / CREST)
      const facing = Math.max(0, nx * vx + ny * vy + nz * vz)
      const rim = Math.pow(1 - facing, 4) * 0.22 * ao
      const albedo = 0.8
      lum[i] = albedo * (diffuse * 0.92 + sky + bounce) + spec * 0.7 + rim
    }

    tone.set(lum)
    dither(lum, ditherKind, fixed)

    const data = image.data
    for (let i = 0; i < W * H; i++) {
      const dark = 1 - Math.min(1, Math.max(0, tone[i]))
      // Ink coverage: on dots are nearly solid (a touch lighter in the light),
      // off dots carry a faint tint that deepens with the shadow.
      const a = lum[i] > 0.5 ? OFF_TINT * dark * dark : 0.8 + 0.2 * dark
      const o = i * 4
      data[o] = PAPER[0] + (INK[0] - PAPER[0]) * a
      data[o + 1] = PAPER[1] + (INK[1] - PAPER[1]) * a
      data[o + 2] = PAPER[2] + (INK[2] - PAPER[2]) * a
      data[o + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
    lightListener?.({ x: light.x, y: light.y })
  }

  // Ease the light toward its target; idle, it drifts round the rook on its own.
  const tick = (time: number) => {
    if (!pointerActive || time - lastPointer > 4000) {
      pointerActive = false
      const t = time / 5200
      target.x = Math.cos(t) * 0.8
      target.y = 0.35 + Math.sin(t * 1.3) * 0.3
    }
    const dx = target.x - light.x
    const dy = target.y - light.y
    if (Math.abs(dx) + Math.abs(dy) > 0.002) {
      light.x += dx * 0.14
      light.y += dy * 0.14
      draw()
    }
    frame = requestAnimationFrame(tick)
  }

  const onPointer = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect()
    // Track the pointer anywhere on the page, relative to the figure's centre.
    target.x = Math.max(-1.6, Math.min(1.6, ((event.clientX - box.left) / box.width) * 2 - 1))
    target.y = Math.max(-1.2, Math.min(1.6, 1 - ((event.clientY - box.top) / box.height) * 2))
    pointerActive = true
    lastPointer = performance.now()
    if (reducedMotion) {
      light.x = target.x
      light.y = target.y
      draw()
    }
  }

  window.addEventListener('pointermove', onPointer)
  draw()
  if (!reducedMotion) frame = requestAnimationFrame(tick)

  return {
    setDither(kind) {
      ditherKind = kind
      shadowsPrimed = false
      draw()
    },
    onLight(listener) {
      lightListener = listener
      listener({ ...light })
    },
    dispose() {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onPointer)
    },
  }
}
