import { AiClient } from '../../ai/aiClient'
import { formatScore, narrate } from '../../ai/narrator'
import type { Sentiment } from '../../ai/narrator'
import { Game, parseSquare, squareName } from '../../core'
import type { Move, PieceType } from '../../core'
import type { BestMoveEvent, SearchEvent, ThinkingEvent } from '../../engine/protocol'
import { isMateScore } from '../../engine/score'
import { query } from '../dom'
import { PIECES, spriteRects } from '../pixelArt'
import type { Sprite } from '../pixelArt'

/**
 * Fig. 02 on the home page: the real engine, in its Web Worker, playing itself
 * on a small pixel board. Each turn its ideas are replayed as thin dashed
 * arrows, then the move it settles on is drawn solid and played. A dithered
 * bar shows the evaluation and a short log narrates, the same way the game does.
 *
 * It only runs while it is on screen and the tab is visible, and it can be
 * paused, restarted and given more or less time to think.
 */

const CELL = 12 // one sprite is 12x12, so a sprite pixel is one SVG unit
const BOARD = CELL * 8
const OFFSET = 5 // room on the left for rank numbers
const MAX_PLIES = 90
const MAX_LOG = 5
const THOUGHT_MS = 320
const DECISION_MS = 650
const AFTER_MOVE_MS = 380
const RESTART_MS = 2600

const MARKS: Readonly<Record<Sentiment, string>> = { good: '▲', bad: '▼', action: '►', info: '·' }

// A little variety so it isn't the same game every visit: the first two moves come from these.
const OPENINGS = ['e2e4', 'd2d4', 'c2c4', 'g1f3']
const REPLIES = ['e7e5', 'c7c5', 'd7d5', 'g8f6', 'e7e6', 'c7c6']

const SVG_NS = 'http://www.w3.org/2000/svg'
const centre = (square: number) => ({ x: OFFSET + (square & 7) * CELL + CELL / 2, y: (square >> 3) * CELL + CELL / 2 })
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)]

/** Keeps only the ink cells whose four neighbours are ink too: the sprite shrunk by one pixel. */
function erode(sprite: Sprite): Sprite {
  const ink = (x: number, y: number) => sprite[y]?.[x] === '#'
  return sprite.map((row, y) =>
    [...row].map((_, x) => (ink(x, y) && ink(x - 1, y) && ink(x + 1, y) && ink(x, y - 1) && ink(x, y + 1) ? '#' : '.')).join(''),
  )
}

/** The static parts of the board: squares, coordinates and the sprites and patterns the pieces use. */
function boardMarkup(): string {
  const squares: string[] = []
  const labels: string[] = []
  for (let row = 0; row < 8; row++) {
    for (let file = 0; file < 8; file++) {
      const dark = (row + file) % 2 === 1
      squares.push(`<rect x="${OFFSET + file * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}" fill="${dark ? 'url(#demo-square)' : '#F2F0EA'}"/>`)
    }
    labels.push(`<text x="2" y="${row * CELL + 7.5}">${8 - row}</text>`)
    labels.push(`<text x="${OFFSET + row * CELL + 6}" y="${BOARD + 5}">${'abcdefgh'[row]}</text>`)
  }
  // Each piece twice: its full silhouette, and the inside of it (one pixel in),
  // which white pieces fill with paper so they read as an ink outline.
  const symbols = (Object.keys(PIECES) as PieceType[])
    .map((type) => {
      const full = `<symbol id="demo-${type}" viewBox="0 0 12 12" width="12" height="12">${spriteRects(PIECES[type])}</symbol>`
      const inside = `<symbol id="demo-${type}-in" viewBox="0 0 12 12" width="12" height="12">${spriteRects(erode(PIECES[type]))}</symbol>`
      return full + inside
    })
    .join('')
  return `
    <defs>
      <pattern id="demo-dither" width="2" height="2" patternUnits="userSpaceOnUse">
        <rect width="2" height="2" fill="#F2F0EA"/><rect width="1" height="1" fill="#0B0B0B"/><rect x="1" y="1" width="1" height="1" fill="#0B0B0B"/>
      </pattern>
      <pattern id="demo-square" width="2" height="2" patternUnits="userSpaceOnUse">
        <rect width="2" height="2" fill="#F2F0EA"/><rect width="1" height="1" fill="#0B0B0B"/>
      </pattern>
      <marker id="demo-head" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="3" markerHeight="3" orient="auto-start-reverse">
        <path d="M0 0 L6 3 L0 6 z" fill="#0B0B0B"/>
      </marker>
      ${symbols}
    </defs>
    <g>${squares.join('')}</g>
    <rect x="${OFFSET}" y="0" width="${BOARD}" height="${BOARD}" fill="none" stroke="#0B0B0B" stroke-width="0.6"/>
    <g class="demo-board__labels">${labels.join('')}</g>
    <g data-layer="highlight"></g>
    <g data-layer="pieces"></g>
    <g data-layer="arrows"></g>`
}

export class EngineDemo {
  private readonly layers: Record<'highlight' | 'pieces' | 'arrows', SVGGElement>
  private readonly evalFill: SVGRectElement
  private readonly evalBand: SVGRectElement
  private readonly evalText: HTMLElement
  private readonly status: HTMLElement
  private readonly log: HTMLElement
  private readonly playButton: HTMLButtonElement

  private client: AiClient | null = null
  private game = new Game()
  private searchId = 0
  private queue: (ThinkingEvent | BestMoveEvent)[] = []
  private timer: number | undefined
  private pumping = false
  private thinkMs = 700

  private userPaused = false
  private onScreen = false
  private pageVisible = !document.hidden
  private running = false
  private readonly observer: IntersectionObserver
  private readonly onVisibility = () => {
    this.pageVisible = !document.hidden
    this.update()
  }

  constructor(root: HTMLElement) {
    const board = query<SVGSVGElement>(root, '[data-ref="board"]')
    board.innerHTML = boardMarkup()
    this.layers = {
      highlight: query(board, '[data-layer="highlight"]'),
      pieces: query(board, '[data-layer="pieces"]'),
      arrows: query(board, '[data-layer="arrows"]'),
    }
    this.evalFill = query(root, '[data-ref="eval-fill"]')
    this.evalBand = query(root, '[data-ref="eval-band"]')
    this.evalText = query(root, '[data-ref="eval-text"]')
    this.status = query(root, '[data-ref="status"]')
    this.log = query(root, '[data-ref="log"]')
    this.playButton = query(root, '[data-ref="play"]')

    this.playButton.addEventListener('click', () => {
      this.userPaused = !this.userPaused
      this.update()
    })
    query(root, '[data-ref="restart"]').addEventListener('click', () => this.restart())
    root.querySelectorAll<HTMLButtonElement>('[data-think]').forEach((button) => {
      button.addEventListener('click', () => {
        this.thinkMs = Number(button.dataset.think)
        root.querySelectorAll('[data-think]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
      })
    })

    this.observer = new IntersectionObserver(([entry]) => {
      this.onScreen = entry.isIntersecting
      this.update()
    }, { threshold: 0.25 })
    this.observer.observe(root)
    document.addEventListener('visibilitychange', this.onVisibility)

    this.renderPosition()
    this.setEval(0)
    this.setStatus('Waiting')
  }

  dispose(): void {
    this.stop()
    this.observer.disconnect()
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.client?.dispose()
    this.client = null
  }

  /** Starts or stops the loop to match the pause button, visibility and scroll position. */
  private update(): void {
    const shouldRun = !this.userPaused && this.onScreen && this.pageVisible
    this.playButton.textContent = this.userPaused ? 'Play' : 'Pause'
    this.playButton.setAttribute('aria-pressed', String(this.userPaused))
    if (shouldRun && !this.running) {
      this.running = true
      this.nextPly()
    } else if (!shouldRun && this.running) {
      this.stop()
      this.setStatus(this.userPaused ? 'Paused' : 'Waiting')
    }
  }

  private stop(): void {
    this.running = false
    window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.client) this.client.forget(this.searchId)
    this.searchId++
    this.queue = []
    this.pumping = false
    this.clearArrows()
  }

  private restart(): void {
    const wasRunning = this.running
    this.stop()
    this.game = new Game()
    this.log.replaceChildren()
    this.layers.highlight.replaceChildren()
    this.renderPosition()
    this.setEval(0)
    if (wasRunning) {
      this.running = true
      this.nextPly()
    } else {
      this.setStatus('Ready')
    }
  }

  private nextPly(): void {
    if (!this.running) return
    const game = this.game
    const ply = game.history.length

    if (game.outcome || ply >= MAX_PLIES) {
      this.setStatus(game.outcome ? 'Game over' : 'Move limit')
      this.timer = window.setTimeout(() => this.restart(), RESTART_MS)
      return
    }

    // The first two moves are picked from a short list, played without thinking.
    if (ply < 2) {
      const options = (ply === 0 ? OPENINGS : REPLIES)
        .map((uci) => game.findLegal(parseSquare(uci.slice(0, 2)), parseSquare(uci.slice(2, 4))))
        .filter((move): move is Move => Boolean(move))
      const move = pick(options)
      this.drawArrow(move, 'decision')
      this.setStatus(`Opening ${squareName(move.from)}–${squareName(move.to)}`)
      this.timer = window.setTimeout(() => this.applyMove(move), DECISION_MS)
      return
    }

    this.client ??= new AiClient()
    const id = ++this.searchId
    this.queue = []
    this.setStatus(`${game.turn === 'w' ? 'White' : 'Black'} is thinking`)
    this.client.search(
      { id, fen: game.position.toFen(), maxDepth: 10, timeMs: this.thinkMs, history: game.previousPositionHashes() },
      (event: SearchEvent) => {
        if (id !== this.searchId) return
        if (event.type === 'error') {
          this.addLog('The engine ran into an error', 'bad')
          this.userPaused = true
          this.update()
          return
        }
        if (event.type === 'thinking') {
          // A newer idea at the same depth replaces one that hasn't been shown yet.
          const last = this.queue[this.queue.length - 1]
          if (last?.type === 'thinking' && last.depth === event.depth) this.queue[this.queue.length - 1] = event
          else this.queue.push(event)
          if (this.queue.length > 4) this.queue.splice(0, this.queue.length - 4)
        } else {
          this.queue.push(event)
        }
        if (!this.pumping) this.pump()
      },
    )
  }

  /** Replays queued thoughts at a readable pace, then plays the decision. */
  private pump(): void {
    if (!this.running) return
    const event = this.queue.shift()
    if (!event) {
      this.pumping = false
      return
    }
    this.pumping = true
    const mover = this.game.turn

    if (event.type === 'thinking') {
      this.drawArrow(event.move, 'candidate')
      this.setEval(event.score)
      const line = narrate(event.move, event.score, { mover, aiColor: mover, final: false, depth: event.depth })
      this.addLog(line.text, line.sentiment)
      this.setStatus(`Depth ${event.depth} · ${(event.nodes / 1000).toFixed(1)}k nodes`)
      this.timer = window.setTimeout(() => this.pump(), THOUGHT_MS)
      return
    }

    const move = event.move
    if (!move) {
      this.timer = window.setTimeout(() => this.restart(), RESTART_MS)
      return
    }
    this.drawArrow(move, 'decision')
    this.setEval(event.score)
    const line = narrate(move, event.score, { mover, aiColor: mover, final: true })
    this.addLog(line.text, line.sentiment)
    this.timer = window.setTimeout(() => {
      this.pumping = false
      this.applyMove(move)
    }, DECISION_MS)
  }

  private applyMove(move: Move): void {
    if (!this.running) return
    this.game.play(move)
    this.clearArrows()
    this.renderPosition()
    this.highlight(move)
    this.timer = window.setTimeout(() => this.nextPly(), AFTER_MOVE_MS)
  }

  private renderPosition(): void {
    const parts: string[] = []
    this.game.position.board.forEach((piece, square) => {
      if (!piece) return
      const x = OFFSET + (square & 7) * CELL
      const y = (square >> 3) * CELL
      // Black pieces are solid ink; white ones are an ink outline filled with paper.
      parts.push(`<use href="#demo-${piece.type}" x="${x}" y="${y}" fill="#0B0B0B"/>`)
      if (piece.color === 'w') parts.push(`<use href="#demo-${piece.type}-in" x="${x}" y="${y}" fill="#F2F0EA"/>`)
    })
    this.layers.pieces.innerHTML = parts.join('')
  }

  private highlight(move: Move): void {
    this.layers.highlight.innerHTML = [move.from, move.to]
      .map((square) => {
        const { x, y } = centre(square)
        return `<rect x="${x - CELL / 2 + 0.5}" y="${y - CELL / 2 + 0.5}" width="${CELL - 1}" height="${CELL - 1}" fill="none" stroke="#0B0B0B" stroke-width="1" stroke-dasharray="1 1"/>`
      })
      .join('')
  }

  private drawArrow(move: Move, kind: 'candidate' | 'decision'): void {
    this.clearArrows()
    const a = centre(move.from)
    const b = centre(move.to)
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const shorten = 3.2
    const ex = b.x - ((b.x - a.x) / length) * shorten
    const ey = b.y - ((b.y - a.y) / length) * shorten
    const line = (stroke: string, width: number, dash?: string, head = false) => {
      const el = document.createElementNS(SVG_NS, 'line')
      el.setAttribute('x1', String(a.x))
      el.setAttribute('y1', String(a.y))
      el.setAttribute('x2', String(ex))
      el.setAttribute('y2', String(ey))
      el.setAttribute('stroke', stroke)
      el.setAttribute('stroke-width', String(width))
      el.setAttribute('stroke-linecap', 'square')
      if (dash) el.setAttribute('stroke-dasharray', dash)
      if (head) el.setAttribute('marker-end', 'url(#demo-head)')
      this.layers.arrows.appendChild(el)
    }
    if (kind === 'candidate') {
      line('#F2F0EA', 2.4, '2.5 1.5')
      line('#0B0B0B', 1, '2.5 1.5', true)
    } else {
      line('#F2F0EA', 3.6)
      line('#0B0B0B', 1.8, undefined, true)
    }
  }

  private clearArrows(): void {
    this.layers.arrows.replaceChildren()
  }

  /** Score in centipawns from white's side; the bar fills with paper from the bottom as white gets better. */
  private setEval(score: number): void {
    const share = isMateScore(score) ? (score > 0 ? 1 : 0) : 1 / (1 + Math.exp(-score / 260))
    const boundary = BOARD * (1 - share)
    this.evalFill.setAttribute('y', String(boundary))
    this.evalFill.setAttribute('height', String(BOARD - boundary))
    // A dithered band where ink meets paper, like a halftone edge.
    this.evalBand.setAttribute('y', String(Math.max(0, boundary - 3)))
    this.evalText.textContent = formatScore(score)
  }

  private setStatus(text: string): void {
    const ply = this.game.history.length
    this.status.textContent = `Ply ${String(ply).padStart(2, '0')} · ${text}`
  }

  private addLog(text: string, sentiment: Sentiment): void {
    const item = document.createElement('li')
    item.className = `demo-log__line is-${sentiment}`
    const mark = document.createElement('span')
    mark.className = 'demo-log__mark'
    mark.setAttribute('aria-hidden', 'true')
    mark.textContent = MARKS[sentiment]
    const body = document.createElement('span')
    body.textContent = text
    item.append(mark, body)
    this.log.appendChild(item)
    while (this.log.children.length > MAX_LOG) this.log.firstElementChild?.remove()
  }
}
