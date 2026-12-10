/**
 * Tiny pixel sprites, drawn as ASCII grids ('#' = ink) and turned into SVG.
 * Every icon in the UI comes from here so they share one grid and one look.
 */

export type Sprite = readonly string[]

/** The Rooke mark: a rook whose left edge breaks up into loose pixels. Same grid as public/logo.svg. */
export const LOGO: Sprite = [
  '........................',
  '........................',
  '.....#.##..##..##.......',
  '.......##..##..##.......',
  '...#....#########.......',
  '.....#.##########.......',
  '.#......########........',
  '......#..######.........',
  '.........######.........',
  '....#....##..##.........',
  '.........##..##.........',
  '..#......##..##.........',
  '......#..######.........',
  '.........######.........',
  '........########........',
  '.......##########.......',
  '........................',
  '......############......',
  '......############......',
  '........................',
  '.....##############.....',
  '.....##############.....',
  '........................',
  '........................',
]

/** 12x12 piece silhouettes for the material trays and the promotion picker. */
export const PIECES: Readonly<Record<'k' | 'q' | 'r' | 'b' | 'n' | 'p', Sprite>> = {
  k: [
    '.....##.....',
    '....####....',
    '.....##.....',
    '...######...',
    '..########..',
    '...######...',
    '....####....',
    '....####....',
    '...######...',
    '..########..',
    '.##########.',
    '............',
  ],
  q: [
    '.#...##...#.',
    '.##..##..##.',
    '.##########.',
    '..########..',
    '...######...',
    '....####....',
    '....####....',
    '....####....',
    '...######...',
    '..########..',
    '.##########.',
    '............',
  ],
  r: [
    '.##.####.##.',
    '.##########.',
    '..########..',
    '...######...',
    '...######...',
    '...######...',
    '...######...',
    '...######...',
    '..########..',
    '..########..',
    '.##########.',
    '............',
  ],
  b: [
    '.....##.....',
    '....####....',
    '...##.###...',
    '...#.####...',
    '...######...',
    '....####....',
    '.....##.....',
    '....####....',
    '...######...',
    '..########..',
    '.##########.',
    '............',
  ],
  n: [
    '.....#.#....',
    '....#####...',
    '...#######..',
    '..####.####.',
    '..#########.',
    '..####..###.',
    '..####......',
    '...####.....',
    '...#####....',
    '..########..',
    '.##########.',
    '............',
  ],
  p: [
    '............',
    '............',
    '.....##.....',
    '....####....',
    '....####....',
    '.....##.....',
    '....####....',
    '....####....',
    '...######...',
    '..########..',
    '.##########.',
    '............',
  ],
}

/** A boxed exclamation mark: the icon on game-over and notice alerts. */
export const NOTICE: Sprite = [
  '############',
  '#..........#',
  '#....##....#',
  '#....##....#',
  '#....##....#',
  '#....##....#',
  '#....##....#',
  '#..........#',
  '#....##....#',
  '#....##....#',
  '#..........#',
  '############',
]

/**
 * SVG markup for a sprite. Ink cells become merged horizontal runs filled with
 * `currentColor`, so the sprite takes the text colour of wherever it sits.
 */
export function spriteSvg(sprite: Sprite, options: { className?: string; label?: string } = {}): string {
  const size = sprite[0].length
  const rects: string[] = []
  sprite.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (row[x] !== '#') {
        x++
        continue
      }
      let width = 0
      while (row[x + width] === '#') width++
      rects.push(`<rect x="${x}" y="${y}" width="${width}" height="1"/>`)
      x += width
    }
  })
  const a11y = options.label ? `role="img" aria-label="${options.label}"` : 'aria-hidden="true"'
  const className = options.className ? ` class="${options.className}"` : ''
  return `<svg${className} viewBox="0 0 ${size} ${sprite.length}" fill="currentColor" shape-rendering="crispEdges" ${a11y}>${rects.join('')}</svg>`
}
