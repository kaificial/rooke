import gsap from 'gsap'

interface Voxel {
  x: number
  y: number
  z: number
}

const CUBE_WIDTH = 22
const CUBE_HEIGHT = 12
const SVG_NS = 'http://www.w3.org/2000/svg'

const PAPER = '#F2F0EA'
const INK = '#0B0B0B'

// Three face fills per state give each cube its fake lighting. On a 1-bit
// screen the in-between tones are dither patterns, defined in `addPatterns`.
const SHADES = {
  rest: { top: PAPER, left: 'url(#rook-dither-50)', right: INK },
  hover: { top: PAPER, left: 'url(#rook-dither-25)', right: 'url(#rook-dither-50)' },
} as const

/** Defines the 25% and 50% dither patterns the cube faces are filled with. */
function addPatterns(svg: SVGElement): void {
  const defs = document.createElementNS(SVG_NS, 'defs')
  defs.innerHTML = `
    <pattern id="rook-dither-50" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="${PAPER}"/>
      <rect width="2" height="2" fill="${INK}"/><rect x="2" y="2" width="2" height="2" fill="${INK}"/>
    </pattern>
    <pattern id="rook-dither-25" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="${PAPER}"/>
      <rect width="2" height="2" fill="${INK}"/>
    </pattern>`
  svg.appendChild(defs)
}

/** A 5x5 slab with its four corners cut off. */
function roundedSlab(z: number): Voxel[] {
  const voxels: Voxel[] = []
  for (let x = -2; x <= 2; x++) {
    for (let y = -2; y <= 2; y++) {
      if (Math.abs(x) === 2 && Math.abs(y) === 2) continue
      voxels.push({ x, y, z })
    }
  }
  return voxels
}

function solidSlab(z: number): Voxel[] {
  const voxels: Voxel[] = []
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) voxels.push({ x, y, z })
  }
  return voxels
}

/** The rook, built layer by layer from the ground up. */
function rookVoxels(): Voxel[] {
  const voxels: Voxel[] = [...roundedSlab(0), ...solidSlab(1)]

  // The shaft is a plus shape rather than a full block.
  for (let z = 2; z <= 5; z++) {
    voxels.push({ x: 0, y: 0, z }, { x: -1, y: 0, z }, { x: 1, y: 0, z }, { x: 0, y: -1, z }, { x: 0, y: 1, z })
  }

  voxels.push(...solidSlab(6), ...roundedSlab(7))

  // Battlements around the top.
  const merlons = [
    [-1, -2], [1, -2], [-1, 2], [1, 2], [-2, -1], [-2, 1], [2, -1], [2, 1],
  ]
  for (const [x, y] of merlons) voxels.push({ x, y, z: 8 })

  // Painter's algorithm: draw back to front so nearer cubes cover farther ones.
  return voxels.sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z))
}

function polygon(points: string, fill: string): SVGPolygonElement {
  const face = document.createElementNS(SVG_NS, 'polygon')
  face.setAttribute('points', points)
  face.setAttribute('fill', fill)
  face.setAttribute('stroke', INK)
  face.setAttribute('stroke-width', '1.5')
  face.setAttribute('stroke-linejoin', 'miter')
  return face
}

/** Pattern fills can't be tweened, so the shade swaps in one step, which suits a 1-bit look anyway. */
function setShade(top: SVGElement, left: SVGElement, right: SVGElement, state: keyof typeof SHADES): void {
  top.setAttribute('fill', SHADES[state].top)
  left.setAttribute('fill', SHADES[state].left)
  right.setAttribute('fill', SHADES[state].right)
}

/**
 * Draws the isometric voxel rook into `svg`: every cube drops in with a
 * staggered GSAP tween and lifts when hovered.
 */
export function mountVoxelRook(svg: SVGElement): void {
  const W = CUBE_WIDTH
  const H = CUBE_HEIGHT
  addPatterns(svg)

  rookVoxels().forEach((voxel, index) => {
    const cx = (voxel.x - voxel.y) * W
    const cy = (voxel.x + voxel.y) * H - voxel.z * 2 * H + 80 // +80 centers the rook in the viewBox

    const top = polygon(`0,${-2 * H} ${W},${-H} 0,0 ${-W},${-H}`, SHADES.rest.top)
    const left = polygon(`0,0 ${-W},${-H} ${-W},${H} 0,${2 * H}`, SHADES.rest.left)
    const right = polygon(`0,0 ${W},${-H} ${W},${H} 0,${2 * H}`, SHADES.rest.right)

    const cube = document.createElementNS(SVG_NS, 'g')
    cube.setAttribute('class', 'isocube')
    cube.append(top, left, right)
    svg.appendChild(cube)

    gsap.set(cube, { x: cx, y: cy - 250, opacity: 0 })
    gsap.to(cube, { y: cy, opacity: 1, duration: 1.5, delay: 0.015 * index, ease: 'back.out(1)' })

    cube.addEventListener('mouseenter', () => {
      gsap.to(cube, { y: cy - 12, duration: 0.3, ease: 'power2.out' })
      setShade(top, left, right, 'hover')
    })
    cube.addEventListener('mouseleave', () => {
      gsap.to(cube, { y: cy, duration: 0.6, ease: 'bounce.out' })
      setShade(top, left, right, 'rest')
    })
  })
}
