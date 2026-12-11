import type { Color, Game, Move } from '../core'

/**
 * Anything that can play one side of a game on its own: Rooke's engine, or
 * Stockfish in the "Rooke vs Stockfish" mode. The game controller asks the
 * player for the side to move, and if there is none, waits for a human.
 */
export interface EnginePlayer {
  /** Shown in the status line, the log and the result: "Rooke", "Stockfish". */
  readonly name: string
  /** The side it plays. Can be changed before a game starts. */
  color: Color
  /**
   * Resolves with the move to play (null when there is none) once the player
   * has finished thinking and showing its thoughts. Rejects with `AiCancelled`
   * when `cancel` is called first.
   */
  chooseMove(game: Game): Promise<Move | null>
  /** Abandons the current search, if any. */
  cancel(): void
}

export class AiCancelled extends Error {
  constructor() {
    super('The engine search was cancelled')
    this.name = 'AiCancelled'
  }
}
