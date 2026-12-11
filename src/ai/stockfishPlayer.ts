import { CONFIG } from '../config'
import { moveFromUci, moveToUci } from '../core'
import type { Color, Game, Move, Position } from '../core'
import { MATE } from '../engine/score'
import { AiCancelled } from './enginePlayer'
import type { EnginePlayer } from './enginePlayer'
import { narrate } from './narrator'
import type { Sentiment } from './narrator'
import type { AiVisualizer } from './visualizer'

/** How strong Stockfish plays. `elo: null` is full strength. */
export interface StockfishLevel {
  id: string
  label: string
  elo: number | null
}

/**
 * Strength presets. Below full strength Stockfish uses its own UCI_Elo
 * limiter (1320 is the lowest it supports). The numbers are Stockfish's
 * calibration, roughly CCRL-style ratings at longer time controls, so treat
 * them as a ladder rather than exact human ratings.
 */
export const STOCKFISH_LEVELS: readonly StockfishLevel[] = [
  { id: '1350', label: 'Elo 1350', elo: 1350 },
  { id: '1700', label: 'Elo 1700', elo: 1700 },
  { id: '2000', label: 'Elo 2000', elo: 2000 },
  { id: '2300', label: 'Elo 2300', elo: 2300 },
  { id: '2600', label: 'Elo 2600', elo: 2600 },
  { id: 'full', label: 'Full strength', elo: null },
]

interface ThoughtLog {
  add(text: string, sentiment: Sentiment): void
}

interface Dependencies {
  color: Color
  visualizer: AiVisualizer
  log: ThoughtLog
  thinkTimeMs: number
  level: StockfishLevel
  thoughtsVisible: () => boolean
}

/** What a UCI "info" line tells us, already turned into core moves and white's point of view. */
interface Info {
  depth: number
  score: number
  pv: Move[]
}

/** The time between redrawing Stockfish's current idea, so the arrows don't flicker. */
const CANDIDATE_INTERVAL_MS = 350

/**
 * Stockfish as a player, running in a Web Worker.
 *
 * The engine is the single-threaded WASM build of Stockfish (stockfish.js,
 * GPL-3.0), copied to public/stockfish/ at install time. It speaks UCI over
 * postMessage. While it thinks, its current best line is drawn with the same
 * arrows Rooke uses, and its decision is written to the log, so the two
 * engines can be watched the same way.
 */
export class StockfishPlayer implements EnginePlayer {
  readonly name = 'Stockfish'
  color: Color

  private readonly deps: Dependencies
  private readonly worker: Worker
  private readonly ready: Promise<void>
  private level: StockfishLevel
  private appliedLevel: StockfishLevel | null = null
  private listener: ((line: string) => void) | null = null
  private failure: Error | null = null
  private abort: (() => void) | null = null
  /** Set while a search is running. */
  private searching = false
  /**
   * Searches that were stopped but whose `bestmove` hasn't arrived yet. UCI
   * output is in order, so until it does, every line belongs to the old search
   * and is dropped.
   */
  private staleSearches = 0
  private startedGame = false

  constructor(deps: Dependencies) {
    this.deps = deps
    this.color = deps.color
    this.level = deps.level
    this.worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish.js`)
    this.worker.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      if (this.staleSearches > 0) {
        if (event.data.startsWith('bestmove')) this.staleSearches--
        return
      }
      this.listener?.(event.data)
    }
    this.ready = new Promise<void>((resolve, reject) => {
      this.worker.onerror = (event) => {
        event.preventDefault()
        this.failure = new Error('Stockfish could not be loaded')
        reject(this.failure)
        this.abort?.()
      }
      this.listener = (line) => {
        if (line === 'uciok') this.send('isready')
        if (line === 'readyok') {
          this.listener = null
          resolve()
        }
      }
      this.send('uci')
    })
    // Keep an early load failure from surfacing as an unhandled rejection; chooseMove reports it.
    this.ready.catch(() => undefined)
  }

  get levelId(): string {
    return this.level.id
  }

  /** Takes effect from the next move. */
  setLevel(level: StockfishLevel): void {
    this.level = level
  }

  chooseMove(game: Game): Promise<Move | null> {
    this.cancel()
    const position = game.position.clone()
    const moves = game.history.map((played) => moveToUci(played.move))
    const mover = position.turn

    return new Promise<Move | null>((resolve, reject) => {
      let finishTimer: number | undefined
      let lastShown = 0
      let shownDepth = 0
      let latest: Info | null = null
      let active = true

      const stop = () => {
        active = false
        window.clearTimeout(finishTimer)
        this.listener = null
        this.abort = null
      }
      this.abort = () => {
        stop()
        if (this.searching) {
          this.send('stop')
          this.searching = false
          this.staleSearches++
        }
        reject(this.failure ?? new AiCancelled())
      }

      const onLine = (line: string) => {
        if (line.startsWith('info ') && line.includes(' pv ')) {
          const info = parseInfo(line, position)
          if (!info) return
          latest = info
          const now = performance.now()
          if (this.deps.thoughtsVisible() && info.depth > shownDepth && now - lastShown >= CANDIDATE_INTERVAL_MS) {
            shownDepth = info.depth
            lastShown = now
            this.deps.visualizer.showCandidate(info.pv[0], info.pv)
          }
          return
        }
        if (!line.startsWith('bestmove')) return
        this.searching = false
        const text = line.split(' ')[1]
        const move = text && text !== '(none)' ? moveFromUci(position, text) ?? null : null
        const info: Info | null = latest
        const final = move && info && info.pv[0]?.from === move.from && info.pv[0]?.to === move.to ? info : null

        const done = () => {
          stop()
          this.deps.visualizer.clear()
          resolve(move)
        }
        if (!move || !this.deps.thoughtsVisible()) {
          finishTimer = window.setTimeout(done, CONFIG.ai.quietMoveDelayMs)
          return
        }
        const pv = final?.pv ?? [move]
        this.deps.visualizer.showDecision(move, pv)
        const score = final?.score ?? 0
        const { text: said, sentiment } = narrate(move, score, { mover, aiColor: this.color, final: true, depth: final?.depth })
        this.deps.log.add(said, sentiment)
        finishTimer = window.setTimeout(done, CONFIG.ai.decisionPauseMs)
      }

      this.ready.then(
        () => {
          if (!active) return // cancelled while loading
          this.listener = onLine
          this.applyLevel()
          if (!this.startedGame) {
            this.send('ucinewgame')
            this.startedGame = true
          }
          this.send(`position fen ${game.startFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`)
          this.searching = true
          this.send(`go movetime ${this.deps.thinkTimeMs}`)
        },
        (error: Error) => {
          stop()
          reject(error)
        },
      )
    })
  }

  cancel(): void {
    this.abort?.()
  }

  dispose(): void {
    this.cancel()
    this.worker.terminate()
  }

  private applyLevel(): void {
    if (this.appliedLevel === this.level) return
    const { elo } = this.level
    if (elo === null) {
      this.send('setoption name UCI_LimitStrength value false')
    } else {
      this.send('setoption name UCI_LimitStrength value true')
      this.send(`setoption name UCI_Elo value ${elo}`)
    }
    this.appliedLevel = this.level
  }

  private send(command: string): void {
    this.worker.postMessage(command)
  }
}

/**
 * Reads depth, score and principal variation from a UCI info line. Scores
 * come relative to the side to move; they are turned into white's point of
 * view, with mates in the same scale as Rooke's (see engine/score.ts).
 */
export function parseInfo(line: string, position: Position): Info | null {
  const tokens = line.split(' ')
  const at = (name: string) => tokens.indexOf(name)
  const depth = Number(tokens[at('depth') + 1])
  const scoreAt = at('score')
  const pvAt = at('pv')
  if (at('depth') < 0 || scoreAt < 0 || pvAt < 0) return null

  const kind = tokens[scoreAt + 1]
  const value = Number(tokens[scoreAt + 2])
  let score: number
  if (kind === 'mate') {
    // "mate 3": the side to move mates in 3 moves (5 plies); "mate -2": it is mated in 2 (4 plies).
    score = value > 0 ? MATE - (2 * value - 1) : -(MATE - 2 * -value)
  } else {
    score = value
  }
  if (position.turn === 'b') score = -score

  const pos = position.clone()
  const pv: Move[] = []
  for (const text of tokens.slice(pvAt + 1)) {
    const move = moveFromUci(pos, text)
    if (!move) break
    pv.push(move)
    pos.makeMove(move)
    if (pv.length >= 8) break
  }
  if (pv.length === 0) return null
  return { depth, score, pv }
}
