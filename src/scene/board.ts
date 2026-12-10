import * as THREE from 'three'
import { isLightSquare } from '../core'
import { BOARD_SIZE, BOARD_TOP, TILE_SIZE, squareToWorld } from './coords'
import { PAPER } from './palette'
import type { Materials } from './materials'

/** An extruded rectangle with softly beveled edges, lying flat. */
function createBeveledBox(width: number, height: number, depth: number, bevel: number, material: THREE.Material) {
  const shape = new THREE.Shape()
  shape.moveTo(-width / 2, -depth / 2)
  shape.lineTo(width / 2, -depth / 2)
  shape.lineTo(width / 2, depth / 2)
  shape.lineTo(-width / 2, depth / 2)
  shape.lineTo(-width / 2, -depth / 2)

  const geometry = new THREE.ExtrudeGeometry(shape, {
    steps: 1,
    depth: height,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: 0,
    bevelSegments: 3,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.rotation.x = -Math.PI / 2
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

const FILES = 'abcdefgh'
const LABEL_SIZE = 0.3

/**
 * A small flat label (a file letter or rank number) in the pixel font, drawn
 * on a canvas. It is redrawn once the web font has loaded.
 */
function createLabel(text: string): THREE.Mesh {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const draw = () => {
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, 64, 64)
    ctx.fillStyle = `#${PAPER.toString(16)}`
    ctx.font = '56px VT323, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 32, 34)
    texture.needsUpdate = true
  }
  draw()
  document.fonts?.load('56px VT323').then(draw, () => {})

  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(LABEL_SIZE, LABEL_SIZE),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  )
  label.rotation.x = -Math.PI / 2
  return label
}

/** a–h along white's edge and 1–8 up the left, on the board's frame. */
function createCoordinates(): THREE.Group {
  const labels = new THREE.Group()
  const edge = (BOARD_SIZE * TILE_SIZE) / 2 + 0.15
  const y = BOARD_TOP + 0.003
  for (let i = 0; i < BOARD_SIZE; i++) {
    const offset = (i - (BOARD_SIZE - 1) / 2) * TILE_SIZE
    const file = createLabel(FILES[i])
    file.position.set(offset, y, edge)
    const rank = createLabel(String(i + 1))
    rank.position.set(-edge, y, -offset)
    labels.add(file, rank)
  }
  return labels
}

/** The 64 squares on their dark frame, with coordinates around the edge. */
export function createBoard(materials: Materials): THREE.Group {
  const board = new THREE.Group()

  const base = createBeveledBox(
    BOARD_SIZE * TILE_SIZE + 0.6,
    BOARD_TOP,
    BOARD_SIZE * TILE_SIZE + 0.6,
    0.05,
    materials.boardBase,
  )
  base.position.y = -0.05
  board.add(base)

  for (let square = 0; square < 64; square++) {
    const material = isLightSquare(square) ? materials.lightSquare : materials.darkSquare
    const tile = createBeveledBox(TILE_SIZE, 0.05, TILE_SIZE, 0.01, material)
    tile.position.copy(squareToWorld(square, BOARD_TOP - 0.02))
    board.add(tile)
  }
  board.add(createCoordinates())
  return board
}
