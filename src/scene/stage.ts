import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { DitherPass } from './ditherPass'
import { INK, PAPER, SLATE } from './palette'

/**
 * Layer for the marks drawn over the board (move markers, AI arrows and
 * ghosts). With dithering on they skip the dither pass and are drawn crisp on top.
 */
export const OVERLAY_LAYER = 1

const DITHER_STORAGE_KEY = 'rooke:dither'

/** Puts an object and everything under it on the overlay layer. */
export function markOverlay(object: THREE.Object3D): void {
  object.traverse((child) => child.layers.set(OVERLAY_LAYER))
}

/** Everything needed to draw a frame: scene, camera, renderer and controls. */
export interface Stage {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly renderer: THREE.WebGLRenderer
  readonly controls: OrbitControls
  /** Whether the optional 1-bit dither look is on. Off by default; remembered between visits. */
  readonly dither: boolean
  setDither(on: boolean): void
  /** Runs every frame before rendering. Returns an unsubscribe function. */
  onFrame(callback: (deltaSeconds: number) => void): () => void
}

export function createStage(container: HTMLElement): Stage {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(SLATE)

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000)
  camera.position.set(10, 10, 10)
  camera.lookAt(0, 0, 0)
  camera.layers.enable(OVERLAY_LAYER)

  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.BasicShadowMap // hard-edged, like a printed shadow
  container.appendChild(renderer.domElement)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.05
  controls.screenSpacePanning = false
  controls.minDistance = 2
  controls.maxDistance = 50
  controls.maxPolarAngle = Math.PI / 2.1 // can't go below the board

  scene.add(new THREE.AmbientLight(0xffffff, 1.1))

  const sun = new THREE.DirectionalLight(0xffffff, 1.8)
  sun.position.set(5, 10, 7.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.left = -10
  sun.shadow.camera.right = 10
  sun.shadow.camera.top = 10
  sun.shadow.camera.bottom = -10
  scene.add(sun)

  const ditherPass = new DitherPass({ ink: INK, slate: SLATE, paper: PAPER })
  let dither = readDitherSetting()
  const resize = () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
    ditherPass.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio())
  }
  resize()
  window.addEventListener('resize', resize)

  const render = () => {
    if (!dither) {
      renderer.render(scene, camera)
      return
    }
    // The board and pieces go through the dither pass; the overlay is drawn
    // after it, unfiltered, so arrows and markers stay sharp.
    camera.layers.disable(OVERLAY_LAYER)
    ditherPass.render(renderer, scene, camera)
    camera.layers.set(OVERLAY_LAYER)
    const background = scene.background
    scene.background = null
    renderer.autoClear = false
    renderer.clearDepth()
    renderer.render(scene, camera)
    renderer.autoClear = true
    scene.background = background
    camera.layers.enable(0)
  }

  const callbacks = new Set<(deltaSeconds: number) => void>()
  const clock = new THREE.Clock()
  renderer.setAnimationLoop(() => {
    const delta = clock.getDelta()
    controls.update()
    callbacks.forEach((callback) => callback(delta))
    render()
  })

  return {
    scene,
    camera,
    renderer,
    controls,
    get dither() {
      return dither
    },
    setDither(on) {
      dither = on
      try {
        localStorage.setItem(DITHER_STORAGE_KEY, on ? '1' : '0')
      } catch {
        // storage can be blocked; the setting just won't be remembered
      }
    },
    onFrame(callback) {
      callbacks.add(callback)
      return () => callbacks.delete(callback)
    },
  }
}

function readDitherSetting(): boolean {
  try {
    return localStorage.getItem(DITHER_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}
