/**
 * Dither primitives for the home page, after the rules of Dither Kit
 * (tripwire.sh/dither-kit), rewritten without React so they fit this
 * vanilla TypeScript page:
 *
 *  - one 4x4 Bayer matrix everywhere, at about 2 CSS px per cell, so every
 *    dithered thing on the page shares a texture;
 *  - two tiers, not holes: a cell the dither turns "off" keeps a faint tint of
 *    the ink instead of showing bare paper, so fills read as tone, not speckle;
 *  - vary opacity, never shade: everything is the one ink at different alphas;
 *  - area fills are dense at their floor and dissolve toward a soft outlined edge.
 */

export const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16))

/** CSS px per dither cell. */
export const CELL_PX = 2
/** An off cell's alpha relative to an on cell's. */
export const OFF_TIER = 0.4
/** Alpha of a filled shape's outline, just under solid so it reads as a soft edge. */
export const BORDER_ALPHA = 0.72

export const INK_RGB = '11,11,11'

export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

/**
 * A tiling SVG pattern in the two-tier style: every cell is ink, at `on`
 * alpha where the Bayer threshold is under `density` and at `on * OFF_TIER`
 * elsewhere. `cell` is the size of one dither cell in the pattern's units.
 */
export function tierPattern(id: string, density: number, on: number, cell = 1): string {
  const cells: string[] = []
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const lit = density > BAYER4[y][x]
      const alpha = lit ? on : on * OFF_TIER
      cells.push(`<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}" fill-opacity="${alpha.toFixed(3)}"/>`)
    }
  }
  return `<pattern id="${id}" width="${4 * cell}" height="${4 * cell}" patternUnits="userSpaceOnUse"><g fill="#0B0B0B">${cells.join('')}</g></pattern>`
}

/**
 * Fills one backing-canvas column from `floor` to `edge` (either direction):
 * solid at the floor, thinning toward the edge, then a soft outline on the edge
 * with a feather row inside it. Dither Kit's area-chart column, in ink.
 */
export function paintColumn(ctx: CanvasRenderingContext2D, x: number, floor: number, edge: number, strength = 1): void {
  const f = Math.round(floor)
  const e = Math.round(edge)
  const step = e < f ? -1 : 1
  const depth = Math.abs(e - f)
  if (depth === 0) {
    ctx.fillStyle = `rgba(${INK_RGB},${BORDER_ALPHA * strength})`
    ctx.fillRect(x, e, 1, 1)
    return
  }
  for (let i = 0; i < depth; i++) {
    const y = f + i * step
    // 1 at the floor, falling to 0 at the edge.
    const density = 1 - i / depth
    const lit = density > BAYER4[y & 3][x & 3]
    const k = 0.3 + density * 0.7
    ctx.fillStyle = `rgba(${INK_RGB},${clamp01((lit ? k : k * OFF_TIER) * strength)})`
    ctx.fillRect(x, y, 1, 1)
  }
  ctx.fillStyle = `rgba(${INK_RGB},${BORDER_ALPHA * strength})`
  ctx.fillRect(x, e, 1, 1)
  if (depth > 1) {
    ctx.fillStyle = `rgba(${INK_RGB},${BORDER_ALPHA * 0.5 * strength})`
    ctx.fillRect(x, e - step, 1, 1)
  }
}

/** Sizes a canvas's backing store to its box at CELL_PX per cell, and returns the grid. */
export function fitBacking(canvas: HTMLCanvasElement): { cols: number; rows: number } {
  const box = canvas.getBoundingClientRect()
  const cols = Math.max(8, Math.round(box.width / CELL_PX))
  const rows = Math.max(4, Math.round(box.height / CELL_PX))
  if (canvas.width !== cols) canvas.width = cols
  if (canvas.height !== rows) canvas.height = rows
  return { cols, rows }
}
