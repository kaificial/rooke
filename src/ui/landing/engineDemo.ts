import { AiClient } from '../../ai/aiClient'
import { formatScore, narrate } from '../../ai/narrator'
import type { Sentiment } from '../../ai/narrator'
import { Game, parseSquare, squareName, toSan } from '../../core'
import type { Move, PieceType } from '../../core'
import type { BestMoveEvent, SearchEvent, ThinkingEvent } from '../../engine/protocol'
import { isMateScore } from '../../engine/score'
import { query } from '../dom'
import { pieceSilhouette, pieceSymbol } from './demoPieces'
import { fitBacking, paintColumn, tierPattern, INK_RGB } from './ditherKit'

/**
 * Fig. 02 on the home page: the real engine, in its Web Worker, playing itself
 * on a pixel board drawn in ink, paper and Dither Kit-style two-tier dither.
 *
 * Each turn its ideas are replayed as dashed arrows, with the line it expects
 * to follow traced on from there; squares it keeps coming back to fill with
 * hatching, darker the more often. Then the move it settles on is drawn solid
 * and played. Beside the board are the search figures (depth, nodes, speed,
 * the expected line in notation) and a running narration, and under it the
 * evaluation after every move as a dithered area chart.
 *
 * It only runs while it is on screen and the tab is visible, and it can be
 * paused, restarted and given more or less time to think.
 */

const CELL = 24 // the pieces are 24x24, so a sprite pixel is one SVG unit
const BOARD = CELL * 8
const OFFSET = 14 // room on the left for rank numbers
const TOP = 6 // and above the board, for the frame
const EVAL_H = 96 // the eval bar's own viewBox height
const MAX_PLIES = 90
const MAX_LOG = 5
const MAX_DEPTH = 10
const PV_SHOWN = 4 // moves of the expected line traced after the candidate
const THOUGHT_MS = 320
const DECISION_MS = 650
const AFTER_MOVE_MS = 380
const RESTART_MS = 2600

/** The board's viewBox, for the markup in landing.ts. */
export const BOARD_VIEWBOX = `0 0 ${OFFSET + BOARD + 6} ${TOP + BOARD + 18}`

const MARKS: Readonly<Record<Sentiment, string>> = { good: '▲', bad: '▼', action: '►', info: '·' }
const INK = '#0B0B0B'
const PAPER = '#F2F0EA'

// A little variety so it isn't the same game every visit: the first two moves come from these.
const OPENINGS = ['e2e4', 'd2d4', 'c2c4', 'g1f3']
const REPLIES = ['e7e5', 'c7c5', 'd7d5', 'g8f6', 'e7e6', 'c7c6']

const SVG_NS = 'http://www.w3.org/2000/svg'
const origin = (square: number) => ({ x: OFFSET + (square & 7) * CELL, y: TOP + (square >> 3) * CELL })
const centre = (square: number) => {
  const { x, y } = origin(square)
  return { x: x + CELL / 2, y: y + CELL / 2 }
}
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)]

/** Diagonal hatching for the search heat: tighter and darker the hotter the square. */
function hatchPattern(id: string, spacing: number, alpha: number): string {
  return `<pattern id="${id}" width="${spacing}" height="${spacing}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.2" height="${spacing}" fill="${INK}" fill-opacity="${alpha}"/></pattern>`
}

/** The static parts of the board: frame, squares, coordinates, and the sprites and patterns the pieces use. */
function boardMarkup(): string {
  const squares: string[] = []
  const labels: string[] = []
  for (let row = 0; row < 8; row++) {
    for (let file = 0; file < 8; file++) {
      if ((row + file) % 2 === 1) squares.push(`<rect x="${OFFSET + file * CELL}" y="${TOP + row * CELL}" width="${CELL}" height="${CELL}" fill="url(#demo-square)"/>`)
    }
    labels.push(`<text x="${OFFSET / 2 - 1}" y="${TOP + row * CELL + CELL / 2 + 2}">${8 - row}</text>`)
    labels.push(`<text x="${OFFSET + row * CELL + CELL / 2}" y="${TOP + BOARD + 12}">${'abcdefgh'[row]}</text>`)
  }
  const types: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k']
  const symbols = types
    .map((type) => {
      const box = `viewBox="0 0 24 24" width="24" height="24"`
      return (
        `<symbol id="demo-${type}-sil" ${box}>${pieceSilhouette(type)}</symbol>` +
        `<symbol id="demo-${type}-w" ${box}>${pieceSymbol(type, 'w')}</symbol>` +
        `<symbol id="demo-${type}-b" ${box}>${pieceSymbol(type, 'b')}</symbol>`
      )
    })
    .join('')
  return `
    <defs>
      <pattern id="demo-dither" width="2" height="2" patternUnits="userSpaceOnUse">
        <rect width="2" height="2" fill="${PAPER}"/><rect width="1" height="1" fill="${INK}"/><rect x="1" y="1" width="1" height="1" fill="${INK}"/>
      </pattern>
      <!-- Layer 1, the board: a pale dither, the quietest thing in the figure. -->
      ${tierPattern('demo-square', 0.5, 0.16)}
      ${tierPattern('demo-last', 0.3, 0.22)}
      ${hatchPattern('demo-heat-1', 6, 0.18)}
      ${hatchPattern('demo-heat-2', 4, 0.26)}
      ${hatchPattern('demo-heat-3', 3, 0.36)}
      <marker id="demo-head" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="3" markerHeight="3" orient="auto-start-reverse">
        <path d="M0 0 L6 3 L0 6 z" fill="${INK}"/>
      </marker>
      ${symbols}
    </defs>
    <rect x="${OFFSET}" y="${TOP}" width="${BOARD}" height="${BOARD}" fill="${PAPER}"/>
    <g>${squares.join('')}</g>
    <g data-layer="heat"></g>
    <g data-layer="highlight"></g>
    <!-- A double frame: a hairline, a paper gap, then the board edge. -->
    <rect x="${OFFSET - 3.5}" y="${TOP - 3.5}" width="${BOARD + 7}" height="${BOARD + 7}" fill="none" stroke="${INK}" stroke-width="0.6"/>
    <rect x="${OFFSET - 0.75}" y="${TOP - 0.75}" width="${BOARD + 1.5}" height="${BOARD + 1.5}" fill="none" stroke="${INK}" stroke-width="1.5"/>
    <g class="demo-board__labels">${labels.join('')}</g>
    <g data-layer="pieces"></g>
    <g data-layer="arrows"></g>`
}

type Layer = 'heat' | 'highlight' | 'pieces' | 'arrows'
type Stat = 'depth' | 'nodes' | 'speed' | 'time' | 'line'

export class EngineDemo {
  private readonly layers: Record<Layer, SVGGElement>
  private readonly evalFill: SVGRectElement
  private readonly evalBand: SVGRectElement
  private readonly evalText: HTMLElement
  private readonly history: HTMLCanvasElement
  private readonly meter: HTMLElement
  private readonly stats: Record<Stat, HTMLElement>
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
  /** How often the engine has looked at each square this turn. */
  private heat = new Map<number, number>()
  /** The evaluation after each move played, for the history chart. */
  private evals: number[] = []

  private userPaused = false
  private onScreen = false
  private pageVisible = !document.hidden
  private running = false
  private readonly observer: IntersectionObserver
  private readonly historyObserver = new ResizeObserver(() => this.renderHistory())
  private readonly onVisibility = () => {
    this.pageVisible = !document.hidden
    this.update()
  }

  constructor(root: HTMLElement) {
    const board = query<SVGSVGElement>(root, '[data-ref="board"]')
    board.innerHTML = boardMarkup()
    this.layers = {
      heat: query(board, '[data-layer="heat"]'),
      highlight: query(board, '[data-layer="highlight"]'),
      pieces: query(board, '[data-layer="pieces"]'),
      arrows: query(board, '[data-layer="arrows"]'),
    }
    this.evalFill = query(root, '[data-ref="eval-fill"]')
    this.evalBand = query(root, '[data-ref="eval-band"]')
    this.evalText = query(root, '[data-ref="eval-text"]')
    this.history = query(root, '[data-ref="history"]')
    this.meter = query(root, '[data-ref="meter"]')
    this.meter.innerHTML = '<i></i>'.repeat(MAX_DEPTH)
    this.stats = {
      depth: query(root, '[data-stat="depth"]'),
      nodes: query(root, '[data-stat="nodes"]'),
      speed: query(root, '[data-stat="speed"]'),
      time: query(root, '[data-stat="time"]'),
      line: query(root, '[data-stat="line"]'),
    }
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
    this.historyObserver.observe(this.history)
    document.addEventListener('visibilitychange', this.onVisibility)

    this.renderPosition()
    this.renderHistory()
    this.clearStats()
    this.setEval(0)
    this.setStatus('Waiting')
  }

  dispose(): void {
    this.stop()
    this.observer.disconnect()
    this.historyObserver.disconnect()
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
    this.evals = []
    this.log.replaceChildren()
    this.layers.highlight.replaceChildren()
    this.clearHeat()
    this.clearStats()
    this.renderPosition()
    this.renderHistory()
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
    this.clearHeat()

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
      this.stats.line.textContent = 'Book move'
      this.setStatus(`Opening ${squareName(move.from)}–${squareName(move.to)}`)
      this.timer = window.setTimeout(() => this.applyMove(move, 0), DECISION_MS)
      return
    }

    this.client ??= new AiClient()
    const id = ++this.searchId
    this.queue = []
    this.setStatus(`${game.turn === 'w' ? 'White' : 'Black'} is thinking`)
    this.client.search(
      { id, fen: game.position.toFen(), maxDepth: MAX_DEPTH, timeMs: this.thinkMs, history: game.previousPositionHashes() },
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
    this.showSearch(event)

    if (event.type === 'thinking') {
      this.addHeat(event.move, event.pv)
      this.drawArrow(event.move, 'candidate', event.pv)
      this.setEval(event.score)
      const line = narrate(event.move, event.score, { mover, aiColor: mover, final: false, depth: event.depth })
      this.addLog(line.text, line.sentiment)
      this.setStatus(`${mover === 'w' ? 'White' : 'Black'} is thinking`)
      this.timer = window.setTimeout(() => this.pump(), THOUGHT_MS)
      return
    }

    const move = event.move
    if (!move) {
      this.timer = window.setTimeout(() => this.restart(), RESTART_MS)
      return
    }
    this.drawArrow(move, 'decision', event.pv)
    this.setEval(event.score)
    const line = narrate(move, event.score, { mover, aiColor: mover, final: true })
    this.addLog(line.text, line.sentiment)
    this.setStatus(`${mover === 'w' ? 'White' : 'Black'} plays ${squareName(move.from)}–${squareName(move.to)}`)
    this.timer = window.setTimeout(() => {
      this.pumping = false
      this.applyMove(move, event.score)
    }, DECISION_MS)
  }

  private applyMove(move: Move, score: number): void {
    if (!this.running) return
    this.game.play(move)
    this.evals.push(score)
    this.clearArrows()
    this.renderPosition()
    this.renderHistory()
    this.highlight(move)
    this.timer = window.setTimeout(() => this.nextPly(), AFTER_MOVE_MS)
  }

  private renderPosition(): void {
    const halos: string[] = []
    const parts: string[] = []
    this.game.position.board.forEach((piece, square) => {
      if (!piece) return
      const { x, y } = origin(square)
      // A paper halo one pixel wide, so a piece always separates from its square.
      halos.push(`<use href="#demo-${piece.type}-sil" x="${x}" y="${y}" fill="${PAPER}" stroke="${PAPER}" stroke-width="2" stroke-linejoin="miter"/>`)
      parts.push(`<use href="#demo-${piece.type}-${piece.color}" x="${x}" y="${y}"/>`)
    })
    this.layers.pieces.innerHTML = halos.join('') + parts.join('')
  }

  /** The last move: a faint tint on both squares, with corner brackets on them. */
  private highlight(move: Move): void {
    const len = 5
    const inset = 2
    this.layers.highlight.innerHTML = [move.from, move.to]
      .map((square) => {
        const { x, y } = origin(square)
        const a = x + inset
        const b = y + inset
        const c = x + CELL - inset
        const d = y + CELL - inset
        const corners = `M${a} ${b + len}V${b}H${a + len} M${c - len} ${b}H${c}V${b + len} M${c} ${d - len}V${d}H${c - len} M${a + len} ${d}H${a}V${d - len}`
        return `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" fill="url(#demo-last)"/><path d="${corners}" fill="none" stroke="${INK}" stroke-width="1.5"/>`
      })
      .join('')
  }

  /** Each idea warms the square it lands on, and more faintly the squares of the line behind it. */
  private addHeat(move: Move, pv: Move[]): void {
    const warm = (square: number, amount: number) => this.heat.set(square, (this.heat.get(square) ?? 0) + amount)
    warm(move.to, 2)
    pv.slice(1, 1 + PV_SHOWN).forEach((step) => warm(step.to, 1))
    this.layers.heat.innerHTML = [...this.heat]
      .map(([square, amount]) => {
        const level = amount >= 6 ? 3 : amount >= 3 ? 2 : 1
        const { x, y } = origin(square)
        return `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" fill="url(#demo-heat-${level})"/>`
      })
      .join('')
  }

  private clearHeat(): void {
    this.heat.clear()
    this.layers.heat.replaceChildren()
  }

  private drawArrow(move: Move, kind: 'candidate' | 'decision', pv: Move[] = []): void {
    this.clearArrows()
    const line = (from: number, to: number, stroke: string, width: number, dash?: string, head = false, shorten = 6.4) => {
      const a = centre(from)
      const b = centre(to)
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const el = document.createElementNS(SVG_NS, 'line')
      el.setAttribute('x1', String(a.x))
      el.setAttribute('y1', String(a.y))
      el.setAttribute('x2', String(b.x - ((b.x - a.x) / length) * shorten))
      el.setAttribute('y2', String(b.y - ((b.y - a.y) / length) * shorten))
      el.setAttribute('stroke', stroke)
      el.setAttribute('stroke-width', String(width))
      el.setAttribute('stroke-linecap', 'square')
      if (dash) el.setAttribute('stroke-dasharray', dash)
      if (head) el.setAttribute('marker-end', 'url(#demo-head)')
      this.layers.arrows.appendChild(el)
    }

    // The line it expects after this move: faint dotted steps, numbered, drawn underneath.
    pv.slice(1, 1 + PV_SHOWN).forEach((step, i) => {
      line(step.from, step.to, PAPER, 3, undefined, false, 3)
      line(step.from, step.to, INK, 1.1, '1.2 1.8', false, 3)
      const { x, y } = centre(step.to)
      const tag = document.createElementNS(SVG_NS, 'g')
      tag.innerHTML = `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" fill="${PAPER}" stroke="${INK}" stroke-width="0.8"/><text class="demo-board__ply" x="${x}" y="${y + 2.6}">${i + 2}</text>`
      this.layers.arrows.appendChild(tag)
    })

    // Layer 3, the arrows: heaviest marks in the figure, cased in paper so they cut cleanly across pieces.
    if (kind === 'candidate') {
      line(move.from, move.to, PAPER, 6, '6 3')
      line(move.from, move.to, INK, 2.6, '6 3', true)
    } else {
      line(move.from, move.to, PAPER, 8.5)
      line(move.from, move.to, INK, 4.4, undefined, true)
    }
  }

  private clearArrows(): void {
    this.layers.arrows.replaceChildren()
  }

  /** The search figures beside the board, and the expected line in notation. */
  private showSearch(event: ThinkingEvent | BestMoveEvent): void {
    const seconds = Math.max(event.elapsedMs, 1) / 1000
    this.stats.depth.textContent = `${event.depth} / ${MAX_DEPTH}`
    this.stats.nodes.textContent = event.nodes >= 1e6 ? `${(event.nodes / 1e6).toFixed(2)}M` : `${(event.nodes / 1000).toFixed(1)}k`
    this.stats.speed.textContent = `${Math.round(event.nodes / seconds / 1000)}k/s`
    this.stats.time.textContent = `${seconds.toFixed(2)}s`
    this.stats.line.textContent = this.lineSan(event.pv.length ? event.pv : event.move ? [event.move] : []) || '—'
    this.meter.querySelectorAll('i').forEach((cell, i) => cell.classList.toggle('is-on', i < event.depth))
  }

  private clearStats(): void {
    for (const key of Object.keys(this.stats) as Stat[]) this.stats[key].textContent = '—'
    this.meter.querySelectorAll('i').forEach((cell) => cell.classList.remove('is-on'))
  }

  /** The expected line as numbered notation, e.g. "12. Nf3 Nc6 13. Bb5". */
  private lineSan(pv: Move[]): string {
    const position = this.game.position.clone()
    let moveNumber = position.fullmove
    const parts: string[] = []
    try {
      pv.slice(0, PV_SHOWN + 1).forEach((move, i) => {
        const white = position.turn === 'w'
        if (white) parts.push(`${moveNumber}.`)
        else if (i === 0) parts.push(`${moveNumber}…`)
        parts.push(toSan(position, move))
        position.makeMove(move)
        if (!white) moveNumber++
      })
    } catch {
      // A line that no longer fits the position (a stale event) just stops early.
    }
    return parts.join(' ')
  }

  /**
   * The evaluation after every move as a Dither Kit area chart in ink: above
   * the midline while white is better, below it while black is, each column
   * dense at the midline and dissolving toward a soft outlined edge.
   */
  private renderHistory(): void {
    const ctx = this.history.getContext('2d')
    if (!ctx) return
    const { cols, rows } = fitBacking(this.history)
    ctx.clearRect(0, 0, cols, rows)
    const mid = Math.floor(rows / 2)
    // The midline, dotted.
    ctx.fillStyle = `rgba(${INK_RGB},0.45)`
    for (let x = 0; x < cols; x += 2) ctx.fillRect(x, mid, 1, 1)
    if (this.evals.length === 0) return
    // The square root of a tanh: small edges stay visible, big ones never run off the chart.
    const lean = (score: number) => (isMateScore(score) ? Math.sign(score) : Math.sign(score) * Math.sqrt(Math.tanh(Math.abs(score) / 300)))
    const reach = mid - 1
    const used = Math.min(cols, Math.ceil((this.evals.length / MAX_PLIES) * cols))
    for (let x = 0; x < used; x++) {
      // Interpolate between the moves either side of this column.
      const t = (x / cols) * MAX_PLIES
      const i = Math.min(Math.floor(t), this.evals.length - 1)
      const j = Math.min(i + 1, this.evals.length - 1)
      const v = lean(this.evals[i]) + (lean(this.evals[j]) - lean(this.evals[i])) * (t - Math.floor(t))
      paintColumn(ctx, x, mid, mid - v * reach)
    }
  }

  /** Score in centipawns from white's side; the bar fills with paper from the bottom as white gets better. */
  private setEval(score: number): void {
    const share = isMateScore(score) ? (score > 0 ? 1 : 0) : 1 / (1 + Math.exp(-score / 260))
    const boundary = EVAL_H * (1 - share)
    this.evalFill.setAttribute('y', String(boundary))
    this.evalFill.setAttribute('height', String(EVAL_H - boundary))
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
