import * as THREE from 'three'
import type { Move } from '../core'
import { BOARD_TOP, squareToWorld } from '../scene/coords'
import type { BoardView } from '../scene/boardView'
import { INK, PAPER } from '../scene/palette'
import { markOverlay } from '../scene/stage'
import type { Stage } from '../scene/stage'

const ARROW_Y = BOARD_TOP + 0.1
const HEAD_LENGTH = 0.28
const DASH = 0.16
const GAP = 0.1

// Arrows ignore depth so pieces never hide them; render order puts the rim under the ink.
const ink = new THREE.MeshBasicMaterial({ color: INK, depthTest: false })
const rim = new THREE.MeshBasicMaterial({ color: PAPER, depthTest: false })
const INK_ORDER = 11
const RIM_ORDER = 10

/**
 * Draws what the engine is thinking onto the 3D board. There is no colour to
 * spend, so state is shown by line style:
 *  - a thin dashed arrow for a move it is still weighing,
 *  - a thick solid arrow with a paper rim for the move it decided on,
 *  - a faint ink wireframe "ghost" of the piece after that move, plus a dashed
 *    line through the rest of the line the engine expects.
 */
export class AiVisualizer {
  private readonly board: BoardView
  private readonly arrows = new THREE.Group()
  private readonly ghosts = new THREE.Group()
  private readonly ghostMaterial = new THREE.MeshBasicMaterial({
    color: INK,
    transparent: true,
    opacity: 0.45,
    wireframe: true,
  })

  constructor(stage: Stage, board: BoardView) {
    this.board = board
    stage.scene.add(this.arrows, this.ghosts)
  }

  /** A move the engine is still weighing. */
  showCandidate(move: Move, pv: Move[]): void {
    this.clear()
    this.addArrow(move, 'candidate')
    this.showLine(pv)
  }

  /** The move the engine settled on. */
  showDecision(move: Move, pv: Move[]): void {
    this.clear()
    this.addArrow(move, 'decision')
    this.showLine(pv)
  }

  clear(): void {
    this.arrows.clear()
    this.ghosts.clear()
  }

  setVisible(visible: boolean): void {
    this.arrows.visible = this.ghosts.visible = visible
  }

  private addArrow(move: Move, kind: 'candidate' | 'decision'): void {
    const start = squareToWorld(move.from, ARROW_Y)
    const end = squareToWorld(move.to, ARROW_Y)
    const length = start.distanceTo(end)
    const shaftLength = length - HEAD_LENGTH

    const arrow = new THREE.Group()
    // lookAt turns the group's +z axis toward `end`, so the parts are laid out along +z.
    const addCylinder = (radius: number, from: number, to: number, material: THREE.Material) => {
      const piece = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, to - from, 10), material)
      piece.rotation.x = Math.PI / 2
      piece.position.z = (from + to) / 2
      piece.renderOrder = material === rim ? RIM_ORDER : INK_ORDER
      arrow.add(piece)
    }
    const addHead = (radius: number, material: THREE.Material, grow = 0) => {
      const head = new THREE.Mesh(new THREE.ConeGeometry(radius, HEAD_LENGTH + grow, 12), material)
      head.rotation.x = Math.PI / 2
      head.position.z = length - (HEAD_LENGTH + grow) / 2 + grow / 2
      head.renderOrder = material === rim ? RIM_ORDER : INK_ORDER
      arrow.add(head)
    }

    if (kind === 'candidate') {
      // Dashed, but with a paper rim like the decision arrow, so it reads over pieces and hatching alike.
      for (let at = 0; at < shaftLength; at += DASH + GAP) {
        const to = Math.min(at + DASH, shaftLength)
        addCylinder(0.07, at, to, rim)
        addCylinder(0.045, at, to, ink)
      }
      addHead(0.15, rim, 0.05)
      addHead(0.12, ink)
    } else {
      // A slightly larger paper rim under the ink, so it reads on dark squares too.
      addCylinder(0.095, 0, shaftLength, rim)
      addHead(0.2, rim, 0.06)
      addCylinder(0.065, 0, shaftLength, ink)
      addHead(0.16, ink)
    }

    arrow.position.copy(start)
    arrow.lookAt(end)
    markOverlay(arrow)
    this.arrows.add(arrow)
  }

  private showLine(pv: Move[]): void {
    const first = pv[0]
    if (!first) return

    // The first move gets a wireframe copy of the piece at its destination...
    const model = this.board.cloneModel(first.from)
    if (model) {
      model.position.copy(squareToWorld(first.to))
      model.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        if (child.userData.outline) child.visible = false
        else child.material = this.ghostMaterial
      })
      markOverlay(model)
      this.ghosts.add(model)
    }

    // ...and the replies that follow are traced as a dashed line over the squares they land on.
    if (pv.length > 1) {
      const points = pv.map((move) => squareToWorld(move.to, BOARD_TOP + 0.5))
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineDashedMaterial({ color: INK, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0.6 }),
      )
      line.computeLineDistances()
      markOverlay(line)
      this.ghosts.add(line)
    }
  }
}
