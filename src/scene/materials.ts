import * as THREE from 'three'
import type { Color } from '../core'
import { INK, PAPER } from './palette'

export interface Materials {
  lightSquare: THREE.MeshToonMaterial
  darkSquare: THREE.MeshToonMaterial
  boardBase: THREE.MeshToonMaterial
  piece: Record<Color, THREE.MeshToonMaterial>
  /** Drawn behind each piece, a little fatter, to give it a hard outline. */
  outline: Record<Color, THREE.MeshBasicMaterial>
  /** A flat ring on the board around each base, so the outline also runs along the bottom. */
  contact: Record<Color, THREE.MeshBasicMaterial>
}

/** Thickness of the piece outlines, in world units (a square is 1). Heavy enough that pieces read from any angle. */
export const OUTLINE_WIDTH = 0.034

/**
 * Three flat light levels instead of a smooth falloff, so pieces shade in
 * bands like a hand-drawn 1-bit illustration. The darkest band is kept fairly
 * light so white pieces stay white in shadow and never sink into the board.
 */
function createToonRamp(): THREE.DataTexture {
  const ramp = new THREE.DataTexture(new Uint8Array([120, 195, 255]), 3, 1, THREE.RedFormat)
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter
  ramp.needsUpdate = true
  return ramp
}

/**
 * Diagonal hatching on paper, one tile per square, for the dark squares.
 * Fine slate lines rather than heavy ink: the board is the background layer,
 * so it stays quieter than the pieces on it and the arrows over them.
 */
function createHatchTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#F2F0EA'
  ctx.fillRect(0, 0, size, size)
  ctx.strokeStyle = '#8A8E95'
  ctx.lineWidth = 3
  // Lines run corner to corner and wrap, so neighbouring tiles join up seamlessly.
  for (let offset = -size; offset <= size; offset += 8) {
    ctx.beginPath()
    ctx.moveTo(offset, size)
    ctx.lineTo(offset + size, 0)
    ctx.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** An unlit back-face material whose vertices are pushed out along their normals. */
function createOutlineMaterial(color: number): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = position + normalize(normal) * ${OUTLINE_WIDTH.toFixed(3)};`,
    )
  }
  return material
}

export function createMaterials(): Materials {
  const gradientMap = createToonRamp()
  const toon = (color: number, extra: THREE.MeshToonMaterialParameters = {}) =>
    new THREE.MeshToonMaterial({ color, gradientMap, ...extra })

  return {
    lightSquare: toon(PAPER),
    darkSquare: toon(0xffffff, { map: createHatchTexture() }),
    boardBase: toon(0x1a1a1a),
    piece: {
      w: toon(0xffffff),
      b: toon(0x161616),
    },
    outline: {
      w: createOutlineMaterial(INK),
      // Black pieces get a paper rim so they still read against the hatched squares.
      b: createOutlineMaterial(PAPER),
    },
    contact: {
      w: new THREE.MeshBasicMaterial({ color: INK, side: THREE.DoubleSide }),
      b: new THREE.MeshBasicMaterial({ color: PAPER, side: THREE.DoubleSide }),
    },
  }
}
