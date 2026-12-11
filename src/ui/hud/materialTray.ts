import type { Color, PieceType, Position } from '../../core'
import { PIECES, spriteSvg } from '../pixelArt'

const ORDER: readonly PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p']
const NAMES: Readonly<Record<PieceType, string>> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }

/** How many of each piece a side starts with. */
const START: Readonly<Record<PieceType, number>> = { k: 1, q: 1, r: 2, b: 2, n: 2, p: 8 }

/**
 * Each side's full set of pieces, shown under the menu bar in the top corners.
 * Pieces that are gone stay in their place in the row, faded and struck
 * through, so you can see at a glance what has been lost. A promoted pawn
 * shows as a lost pawn plus an extra piece of what it became.
 */
export class MaterialTray {
  private readonly trays: Record<Color, HTMLElement>

  constructor() {
    this.trays = { w: this.createTray('white-material'), b: this.createTray('black-material') }
  }

  mount(parent: HTMLElement = document.body): void {
    parent.append(this.trays.w, this.trays.b)
  }

  update(position: Position): void {
    const alive: Record<Color, Record<PieceType, number>> = {
      w: { k: 0, q: 0, r: 0, b: 0, n: 0, p: 0 },
      b: { k: 0, q: 0, r: 0, b: 0, n: 0, p: 0 },
    }
    for (const piece of position.board) {
      if (piece) alive[piece.color][piece.type]++
    }
    for (const color of ['w', 'b'] as const) {
      const slots: string[] = []
      const lost: string[] = []
      for (const type of ORDER) {
        const have = alive[color][type]
        const slotCount = Math.max(START[type], have)
        for (let i = 0; i < slotCount; i++) {
          const dead = i >= have
          if (dead) lost.push(NAMES[type])
          slots.push(`<span class="material-slot${dead ? ' material-slot--dead' : ''}">${spriteSvg(PIECES[type])}</span>`)
        }
      }
      this.trays[color].innerHTML = slots.join('')
      const side = color === 'w' ? 'White' : 'Black'
      this.trays[color].setAttribute('aria-label', lost.length ? `${side} has lost: ${lost.join(', ')}` : `${side} has lost nothing`)
    }
  }

  private createTray(id: string): HTMLElement {
    const tray = document.createElement('div')
    tray.id = id
    tray.className = 'material-tray'
    tray.setAttribute('role', 'img')
    return tray
  }
}
