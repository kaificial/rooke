import { AiCancelled } from '../ai/enginePlayer'
import type { EnginePlayer } from '../ai/enginePlayer'
import type { AiVisualizer } from '../ai/visualizer'
import { CONFIG } from '../config'
import { Game } from '../core'
import type { Color, Move, Outcome, Square } from '../core'
import type { BoardView } from '../scene/boardView'
import type { Hud } from '../ui/hud/hud'
import { ChessClock } from './clock'

interface Dependencies {
  board: BoardView
  hud: Hud
  /**
   * The engines and which side each plays. A side without one is played by
   * the human: both in sandbox mode, neither when two engines play each other.
   */
  players: EnginePlayer[]
  visualizer: AiVisualizer | null
}

const sideName = (color: Color) => (color === 'w' ? 'White' : 'Black')

function describeOutcome(outcome: Outcome, nameOf: (color: Color) => string): string {
  switch (outcome.kind) {
    case 'checkmate':
      return `Checkmate! ${nameOf(outcome.winner)} wins!`
    case 'timeout':
      return `${nameOf(outcome.winner)} wins on time`
    case 'draw':
      return {
        stalemate: 'Draw by stalemate',
        'fifty-move': 'Draw by the fifty-move rule',
        repetition: 'Draw by repetition',
        'insufficient-material': 'Draw: not enough material',
        'timeout-vs-insufficient': 'Draw: time ran out, but no mate was possible',
      }[outcome.reason]
  }
}

/**
 * Runs one game: turns player input into moves, keeps the rules, the 3D
 * board, the clocks and the HUD in step, and hands the engine its turn.
 *
 * The rules live in `Game`, the pictures in `BoardView`; this class only
 * decides what happens when, and is the one place that knows about both.
 */
export class GameController {
  private readonly game = new Game()
  private readonly board: BoardView
  private readonly hud: Hud
  private readonly players: EnginePlayer[]
  private readonly visualizer: AiVisualizer | null
  private readonly clock: ChessClock

  private started = false
  /** True while a move is animating, the engine is thinking or a promotion is being chosen. */
  private busy = false
  private selected: Square | null = null
  private selectedMoves: Move[] = []
  private thoughtsShown = true

  constructor(deps: Dependencies) {
    this.board = deps.board
    this.hud = deps.hud
    this.players = deps.players
    this.visualizer = deps.visualizer

    this.clock = new ChessClock(CONFIG.clock.seconds, {
      onTick: (color, seconds) => this.hud.clocks.setTime(color, seconds),
      onFlag: (color) => this.endGame(this.game.flag(color)),
    })

    this.board.setPosition(this.game.position)
    this.hud.material.update(this.game.position)
    this.hud.sidebar.setStatus(this.players.length > 1 ? 'Press Start to watch' : 'Press Start to play')
  }

  /** The Start button: begins the clocks and allows moves, or sets the engines going. */
  start(): void {
    if (this.started) return
    this.started = true
    this.hud.markStarted()
    this.hud.sidebar.setStatus(this.statusText())
    this.clock.start(this.game.turn)
    this.hud.clocks.setActive(this.game.turn)
    void this.continueGame()
  }

  get hasStarted(): boolean {
    return this.started
  }

  /** Before the game starts, the engines can trade sides (in engine-versus-engine games). */
  swapSides(): boolean {
    if (this.started) return false
    for (const player of this.players) player.color = player.color === 'w' ? 'b' : 'w'
    this.hud.sidebar.setStatus('Press Start to watch')
    return true
  }

  /** The engine playing `color`, if any. */
  private playerFor(color: Color): EnginePlayer | undefined {
    return this.players.find((player) => player.color === color)
  }

  /** "Rooke (White)" when an engine plays that side, plain "White" otherwise. */
  private nameOf(color: Color): string {
    const player = this.playerFor(color)
    return player && this.players.length > 1 ? `${player.name} (${sideName(color)})` : sideName(color)
  }

  get thoughtsVisible(): boolean {
    return this.thoughtsShown
  }

  toggleThoughts(): void {
    this.thoughtsShown = !this.thoughtsShown
    this.hud.setThoughtsShown(this.thoughtsShown)
    this.hud.setLogsEnabled(this.thoughtsShown)
    this.visualizer?.setVisible(this.thoughtsShown)
  }

  /** A tap on the 3D canvas, in client coordinates. */
  handleTap(clientX: number, clientY: number): void {
    if (!this.playerCanMove()) return

    const pick = this.board.pick(clientX, clientY)

    if (pick?.kind === 'target' && this.selected !== null) {
      void this.playerMove(pick.square)
      return
    }

    if (pick?.kind === 'piece') {
      const piece = this.board.pieceAt(pick.square)
      if (piece && piece.color === this.game.turn) {
        this.select(pick.square)
        return
      }
    }
    this.deselect()
  }

  private playerCanMove(): boolean {
    if (!this.started || this.busy || this.game.outcome) return false
    return !this.playerFor(this.game.turn)
  }

  private select(square: Square): void {
    this.selected = square
    this.selectedMoves = this.game.legalMovesFrom(square)
    this.board.select(square)
    this.board.showTargets([...new Set(this.selectedMoves.map((move) => move.to))])
  }

  private deselect(): void {
    this.selected = null
    this.selectedMoves = []
    this.board.select(null)
    this.board.clearTargets()
  }

  private async playerMove(target: Square): Promise<void> {
    const options = this.selectedMoves.filter((move) => move.to === target)
    if (options.length === 0) return

    let move = options[0]
    if (options.some((option) => option.promotion)) {
      this.busy = true
      const choice = await this.hud.sidebar.askPromotion(this.game.turn)
      move = options.find((option) => option.promotion === choice) ?? move
      this.busy = false
    }

    await this.commit(move)
    await this.continueGame()
  }

  /** Plays a legal move in the rules, then shows it on the board. */
  private async commit(move: Move): Promise<void> {
    if (this.game.outcome) return // e.g. a flag fell while a promotion was being chosen
    this.busy = true
    this.deselect()

    const played = this.game.play(move)
    this.hud.sidebar.addMove(played)

    if (this.game.outcome) {
      this.endGame(this.game.outcome)
    } else {
      this.clock.switchTo(this.game.turn)
      this.hud.clocks.setActive(this.game.turn)
      this.hud.sidebar.setStatus(this.statusText())
    }

    await this.board.applyMove(played.move)
    this.hud.material.update(this.game.position)
    this.busy = false
  }

  /** After a move: while it is an engine's turn, let it play. Two engines keep this going to the end. */
  private async continueGame(): Promise<void> {
    for (;;) {
      const player = this.playerFor(this.game.turn)
      if (!player || this.game.outcome || !this.started) return

      this.busy = true
      this.hud.sidebar.setStatus(`${this.statusText()} - thinking...`)
      try {
        const move = await player.chooseMove(this.game)
        if (!move || this.game.outcome) return
        await this.commit(move)
      } catch (error) {
        if (error instanceof AiCancelled) return
        console.error(`${player.name} failed to move:`, error)
        const message = error instanceof Error ? error.message : 'unknown error'
        this.hud.sidebar.setStatus(`${player.name} ran into an error: ${message}`)
        this.clock.stop()
        this.hud.clocks.setActive(null)
        return
      } finally {
        this.busy = false
      }
    }
  }

  private endGame(outcome: Outcome): void {
    this.clock.stop()
    for (const player of this.players) player.cancel()
    this.visualizer?.clear()
    this.hud.clocks.setActive(null)
    const text = describeOutcome(outcome, (color) => this.nameOf(color))
    this.hud.sidebar.setStatus(text)
    void this.hud.announce(text)
  }

  private statusText(): string {
    return `${this.nameOf(this.game.turn)}'s Turn${this.game.inCheck ? ' (CHECK)' : ''}`
  }
}
