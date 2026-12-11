import type { PieceType } from '../../core'

/**
 * Detailed 24x24 pixel pieces for the board in Fig. 02, twice the resolution
 * of the 12x12 icons in pixelArt.ts.
 *
 * Each sprite is drawn with three marks:
 *   '#'  the outline
 *   'o'  the body
 *   'd'  where a detail line once was (bands, the bishop's slit); now drawn as body
 *
 * `pieceSymbol` draws them flat in two tones, with no shading.
 */

/** Builds a symmetric sprite from its left halves (12 characters each). */
const mirror = (halves: string[]): string[] => halves.map((half) => half + [...half].reverse().join(''))

const EMPTY = '........................'

/** The shared turned base: a collar, a band and a plinth. */
const BASE_HALVES = ['......#ooooo', '.....#dddddd', '....#ooooooo', '....#ooooooo', '....########']

const pad = (rows: string[]) => {
  const out = [...rows]
  while (out.length < 24) out.push(EMPTY)
  return out
}

export const DEMO_PIECES: Readonly<Record<PieceType, readonly string[]>> = {
  p: pad([
    EMPTY, EMPTY, EMPTY,
    ...mirror([
      '..........##',
      '.........#oo',
      '........#ooo',
      '........#ooo',
      '........#ooo',
      '.........#oo',
      '........##oo',
      '.......#oooo',
      '........##oo',
      '.........#oo',
      '.........#oo',
      '........#ooo',
      '........#ooo',
      '.......#oooo',
      ...BASE_HALVES,
    ]),
  ]),
  r: pad([
    EMPTY, EMPTY,
    ...mirror([
      '.....####.##',
      '.....#oo#.#o',
      '.....#oo###o',
      '.....#oooooo',
      '.....#dddddd',
      '......#ooooo',
      '.......#oooo',
      '.......#oooo',
      '.......#oooo',
      '.......#dddd',
      '.......#oodo',
      '.......#oodo',
      '.......#dddd',
      '.......#odoo',
      ...BASE_HALVES,
    ]),
  ]),
  n: pad([
    EMPTY, EMPTY,
    '..........#..#..........',
    '.........#o##o#.........',
    '........#oooooo#........',
    '.......#ooooooooo#......',
    '......#oodoooooooo#.....',
    '.....#oooooooooodoo#....',
    '....#oooooooooooodoo#...',
    '...#ooooooooooooodoo#...',
    '....#ooo#ooooooodooo#...',
    '.....###.#ooooooodoo#...',
    '.........#oooooodoo#....',
    '........#oooooodooo#....',
    '........#ooooooo#.......',
    '.......#ooooooooo#......',
    ...mirror(BASE_HALVES),
  ]),
  b: pad([
    EMPTY,
    '...........##...........',
    '..........#oo#..........',
    '...........##...........',
    '.........##oo##.........',
    '........#oooodo#........',
    '.......#oooodooo#.......',
    '.......#ooodoooo#.......',
    '.......#oodooooo#.......',
    '.......#oooooooo#.......',
    '........#oooooo#........',
    '.........#oooo#.........',
    '........#dddddd#........',
    '.........#oooo#.........',
    '.........#oooo#.........',
    '........#oooooo#........',
    '.......#oooooooo#.......',
    ...mirror(BASE_HALVES),
  ]),
  q: pad([
    EMPTY,
    ...mirror([
      '..##...##..#',
      '..##...##..#',
      '...#...#...#',
      '...##..##.##',
      '...#o#.#o##o',
      '....#o##oooo',
      '....#ooooooo',
      '....#ddddddd',
      '.....#oooooo',
      '......#ooooo',
      '.......#oooo',
      '........#ooo',
      '........#ooo',
      '.......#dddd',
      '........#ooo',
      '.......#oooo',
      ...BASE_HALVES,
    ]),
  ]),
  k: pad([
    ...mirror([
      '..........##',
      '........###o',
      '........#ooo',
      '........###o',
      '....####.#oo',
      '...#oooo##oo',
      '...#oooooooo',
      '...#oooooooo',
      '....#ooooooo',
      '....#ddddddd',
      '.....#oooooo',
      '......#ooooo',
      '.......#oooo',
      '.......#oooo',
      '......#ddddd',
      '.......#oooo',
      ...BASE_HALVES,
    ]),
  ]),
}

/** Every sprite must be 24x24; a typo in a row would otherwise shift a piece silently. */
for (const [type, rows] of Object.entries(DEMO_PIECES)) {
  if (rows.length !== 24 || rows.some((row) => row.length !== 24)) throw new Error(`Demo piece ${type} is not 24x24`)
}

/**
 * The SVG body of one piece in one colour, as merged runs of 1x1 rects: flat
 * and two-tone, so the shape reads at a glance. White pieces are a paper body
 * inside an ink outline; black pieces are solid ink. The detail marks are
 * drawn as body, with no shading or highlights.
 */
export function pieceSymbol(type: PieceType, color: 'w' | 'b'): string {
  const ink: string[] = []
  const paper: string[] = []
  DEMO_PIECES[type].forEach((row, y) => {
    const toneAt = (x: number): 'ink' | 'paper' | null => {
      const mark = row[x]
      if (mark === '.') return null
      if (mark === '#' || color === 'b') return 'ink'
      return 'paper'
    }
    let x = 0
    while (x < 24) {
      const tone = toneAt(x)
      if (!tone) {
        x++
        continue
      }
      let w = 1
      while (x + w < 24 && toneAt(x + w) === tone) w++
      ;(tone === 'ink' ? ink : paper).push(`<rect x="${x}" y="${y}" width="${w}" height="1"/>`)
      x += w
    }
  })
  return `<g fill="#0B0B0B">${ink.join('')}</g><g fill="#F2F0EA">${paper.join('')}</g>`
}

/** The piece's silhouette alone, for its halo and drop shadow. */
export function pieceSilhouette(type: PieceType): string {
  const rects: string[] = []
  DEMO_PIECES[type].forEach((row, y) => {
    let x = 0
    while (x < 24) {
      if (row[x] === '.') {
        x++
        continue
      }
      let w = 0
      while (x + w < 24 && row[x + w] !== '.') w++
      rects.push(`<rect x="${x}" y="${y}" width="${w}" height="1"/>`)
      x += w
    }
  })
  return rects.join('')
}
