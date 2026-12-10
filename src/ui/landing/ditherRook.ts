/**
 * Fig. 01 on the home page: a rook drawn as a lathe (a profile spun around its
 * axis), lit by a light that follows the pointer, and printed in pure ink and
 * paper with an ordered Bayer dither. Everything is computed per pixel on a
 * small canvas and scaled up with hard edges, so each dot is one chunky pixel.
 */

export type MatrixSize = 2 | 4 | 8

export interface LightReading {
  /** Light position, -1..1 across the figure, +y up. */
  x: number
  y: number
}

export interface DitherRook {
  setMatrix(size: MatrixSize): void
  /** Called whenever the light moves, for the readout under the figure. */
  onLight(listener: (light: LightReading) => void): void
  dispose(): void
}

const W = 120
const H = 150
const CX = W / 2
const INK = [11, 11, 11]
const PAPER = [242, 240, 234]

/** Bayer matrices, generated rather than typed out: M(2n) from M(n). */
function bayer(size: MatrixSize): Float32Array {
  let m = [[0]]
  while (m.length < size) {
    const n = m.length
    const next: number[][] = Array.from({ length: n * 2 }, () => new Array<number>(n * 2).fill(0))
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = m[y][x] * 4
        next[y][x] = v
        next[y][x + n] = v + 2
        next[y + n][x] = v + 3
        next[y + n][x + n] = v + 1
      }
    }
    m = next
  }
  const out = new Float32Array(size * size)
  m.flat().forEach((v, i) => (out[i] = (v + 0.5) / (size * size)))
  return out
}

/**
 * Half-width of the rook at each row, top to bottom, in canvas pixels, plus the
 * slope of the profile there (for the vertical part of the surface normal).
 * Zero means empty. Rows of the crown also get gaps cut for the battlements.
 */
function rookProfile(): { radius: Float32Array; slope: Float32Array } {
  const radius = new Float32Array(H)
  const stops: [number, number][] = [
    // [row, half-width] — linear between stops; a repeated row makes a step.
    [14, 0], [14, 27], [40, 27], [40, 26], [46, 19], [52, 17], [96, 20],
    [100, 24], [104, 24], [104, 21], [107, 21], [107, 29], [114, 29],
    [114, 33], [124, 33], [124, 0],
  ]
  for (let i = 0; i < stops.length - 1; i++) {
    const [y0, r0] = stops[i]
    const [y1, r1] = stops[i + 1]
    for (let y = y0; y < y1; y++) radius[y] = r0 + ((r1 - r0) * (y - y0)) / Math.max(1, y1 - y0)
  }
  const slope = new Float32Array(H)
  for (let y = 1; y < H - 1; y++) {
    if (radius[y] > 0) slope[y] = (radius[y + 1] - radius[y - 1]) / 2
  }
  return { radius, slope }
}

/** Battlement gaps: on the crown's top rows, the front-facing notches are empty. */
function isNotch(x: number, y: number): boolean {
  if (y >= 24) return false
  const dx = Math.abs(x - CX)
  return dx < 4 || (dx > 12 && dx < 17)
}

export function mountDitherRook(canvas: HTMLCanvasElement, initialMatrix: MatrixSize = 4): DitherRook {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(W, H)
  const { radius, slope } = rookProfile()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  let matrixSize: MatrixSize = initialMatrix
  let matrix = bayer(matrixSize)
  // Light in figure space: x right, y up, z toward the viewer.
  const light = { x: -0.55, y: 0.45 }
  const target = { ...light }
  let pointerActive = false
  let lastPointer = 0
  let frame = 0
  let lightListener: ((light: LightReading) => void) | null = null

  const draw = () => {
    const len = Math.hypot(light.x, light.y, 0.9)
    const lx = light.x / len
    const ly = light.y / len
    const lz = 0.9 / len
    // The cast shadow falls on the floor away from the light.
    const shadowX = CX - light.x * 26
    const floorY = 124

    const data = image.data
    for (let y = 0; y < H; y++) {
      const r = radius[y]
      for (let x = 0; x < W; x++) {
        let lum: number
        const dx = x + 0.5 - CX
        if (r > 0 && Math.abs(dx) < r && !isNotch(x, y)) {
          // Surface normal of a lathe: around the axis from dx/r, tipped by the profile slope.
          const nx = dx / r
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx))
          const ny = -slope[y] * 0.6
          const nLen = Math.hypot(nx, ny, nz)
          const diffuse = Math.max(0, (nx * lx + ny * ly + nz * lz) / nLen)
          // A tight highlight where the surface faces halfway between light and eye.
          const hx = lx
          const hy = ly
          const hz = lz + 1
          const hLen = Math.hypot(hx, hy, hz)
          const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / (nLen * hLen)), 24)
          lum = 0.08 + 0.78 * diffuse + 0.5 * spec
          // Flat tops of ledges catch the light from above.
          if (radius[y - 1] < r - 1.5) lum = 0.35 + 0.6 * Math.max(0, ly)
        } else {
          // The floor: paper, with a soft cast shadow and a contact shadow at the base.
          lum = 1
          const sx = (x - shadowX) / 46
          const sy = (y - floorY - 4) / 7
          const shadow = sx * sx + sy * sy
          if (y > floorY - 2 && shadow < 1) lum = 0.55 + 0.45 * shadow
          // A faint vignette so the page edge is never flat white.
          lum -= 0.06 * Math.max(0, Math.hypot((x - CX) / CX, (y - H / 2) / (H / 2)) - 0.9)
        }

        const threshold = matrix[(y % matrixSize) * matrixSize + (x % matrixSize)]
        const colour = lum > threshold ? PAPER : INK
        const i = (y * W + x) * 4
        data[i] = colour[0]
        data[i + 1] = colour[1]
        data[i + 2] = colour[2]
        data[i + 3] = 255
      }
    }
    ctx.putImageData(image, 0, 0)
    lightListener?.({ x: light.x, y: light.y })
  }

  // Ease the light toward its target; idle, it drifts round the rook on its own.
  const tick = (time: number) => {
    if (!pointerActive || time - lastPointer > 4000) {
      pointerActive = false
      if (!reducedMotion) {
        const t = time / 5200
        target.x = Math.cos(t) * 0.8
        target.y = 0.35 + Math.sin(t * 1.3) * 0.3
      }
    }
    const before = light.x + light.y
    light.x += (target.x - light.x) * 0.14
    light.y += (target.y - light.y) * 0.14
    if (Math.abs(light.x + light.y - before) > 0.0005) draw()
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
    setMatrix(size) {
      matrixSize = size
      matrix = bayer(size)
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
