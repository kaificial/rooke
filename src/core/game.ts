import { hasLegalMove, legalMoves } from './movegen'
import { Position, START_FEN } from './position'
import { toSan } from './san'
import { isLightSquare } from './squares'
import { opposite } from './types'
import type { Color, Move, PromotionType, Square } from './types'

export type DrawReason =
  | 'stalemate'
  | 'fifty-move'
  | 'repetition'
  | 'insufficient-material'
  /** A flag fell, but the opponent had nothing left that could ever mate (FIDE 6.9). */
  | 'timeout-vs-insufficient'

export type Outcome =
  | { kind: 'checkmate'; winner: Color }
  | { kind: 'timeout'; winner: Color }
  | { kind: 'draw'; reason: DrawReason }

export interface PlayedMove {
  move: Move
  san: string
  color: Color
  /** Full move number the move was played on. */
  moveNumber: number
  check: boolean
}

/**
 * One game of chess: the position plus everything that depends on how we got
 * there (move list, repetition counts, result).
 */
export class Game {
  readonly position: Position
  readonly history: PlayedMove[] = []
  /** The FEN the game started from, so the moves can be replayed (e.g. by a UCI engine). */
  readonly startFen: string

  private readonly seen = new Map<string, number>()
  /** Hash of every position the game has been in, in order, ending with the current one. */
  private readonly hashes: number[] = []
  private result: Outcome | null = null

  constructor(fen: string = START_FEN) {
    this.position = Position.fromFen(fen)
    this.startFen = this.position.toFen()
    this.seen.set(this.position.key(), 1)
    this.hashes.push(this.position.hashLo, this.position.hashHi)
    this.result = this.evaluateOutcome()
  }

  get turn(): Color {
    return this.position.turn
  }

  get outcome(): Outcome | null {
    return this.result
  }

  get inCheck(): boolean {
    return this.position.inCheck()
  }

  /**
   * Hashes of the positions before the current one, as flat [lo, hi, ...] pairs.
   * The engine uses them to notice when a move would repeat a position.
   */
  previousPositionHashes(): number[] {
    return this.hashes.slice(0, -2)
  }

  legalMoves(): Move[] {
    return legalMoves(this.position)
  }

  legalMovesFrom(square: Square): Move[] {
    return this.legalMoves().filter((move) => move.from === square)
  }

  /** Looks a move up by its endpoints, so callers don't have to build flags. */
  findLegal(from: Square, to: Square, promotion?: PromotionType): Move | undefined {
    return this.legalMoves().find(
      (move) => move.from === from && move.to === to && move.promotion === promotion,
    )
  }

  /** Plays a move. Throws if it isn't legal in the current position. */
  play(candidate: Pick<Move, 'from' | 'to' | 'promotion'>): PlayedMove {
    if (this.result) throw new Error('The game is already over')
    const move = this.findLegal(candidate.from, candidate.to, candidate.promotion)
    if (!move) throw new Error(`Illegal move: ${candidate.from} -> ${candidate.to}`)

    const color = this.position.turn
    const moveNumber = this.position.fullmove
    const san = toSan(this.position, move)

    this.position.makeMove(move)
    const key = this.position.key()
    this.seen.set(key, (this.seen.get(key) ?? 0) + 1)
    this.hashes.push(this.position.hashLo, this.position.hashHi)

    const played: PlayedMove = { move, san, color, moveNumber, check: san.endsWith('+') || san.endsWith('#') }
    this.history.push(played)
    this.result = this.evaluateOutcome()
    return played
  }

  /**
   * Ends the game because a player ran out of time. That loses, unless the
   * opponent could not checkmate by any series of legal moves, which is a draw.
   */
  flag(loser: Color): Outcome {
    if (this.result) return this.result
    const winner = opposite(loser)
    this.result = canEverMate(this.position, winner)
      ? { kind: 'timeout', winner }
      : { kind: 'draw', reason: 'timeout-vs-insufficient' }
    return this.result
  }

  private evaluateOutcome(): Outcome | null {
    const pos = this.position
    if (!hasLegalMove(pos)) {
      return pos.inCheck()
        ? { kind: 'checkmate', winner: opposite(pos.turn) }
        : { kind: 'draw', reason: 'stalemate' }
    }
    if (hasInsufficientMaterial(pos)) return { kind: 'draw', reason: 'insufficient-material' }
    if (pos.halfmove >= 100) return { kind: 'draw', reason: 'fifty-move' }
    if ((this.seen.get(pos.key()) ?? 0) >= 3) return { kind: 'draw', reason: 'repetition' }
    return null
  }
}

/** K vs K, K+minor vs K, or bishops that all live on one square color. */
export function hasInsufficientMaterial(pos: Position): boolean {
  const minors: { type: 'n' | 'b'; square: Square }[] = []
  for (let sq = 0; sq < 64; sq++) {
    const piece = pos.board[sq]
    if (!piece || piece.type === 'k') continue
    if (piece.type === 'n' || piece.type === 'b') minors.push({ type: piece.type, square: sq })
    else return false // any pawn, rook or queen can still mate
  }

  if (minors.length <= 1) return true
  if (minors.every((m) => m.type === 'b')) {
    const firstColor = isLightSquare(minors[0].square)
    return minors.every((m) => isLightSquare(m.square) === firstColor)
  }
  return false
}

/**
 * Could `color` deliver mate by some sequence of legal moves, however
 * cooperative the opponent? Used when the opponent's flag falls.
 *
 *  - A lone king never mates.
 *  - King and one knight mates only when the other side has some piece of its
 *    own to box its king in.
 *  - King and bishops that all stand on one square color mates only when the
 *    other side has something that can block the opposite color: a pawn, a
 *    knight, a rook, a queen or a bishop of the other color.
 *  - Anything more (a pawn, rook, queen, two minors of different kinds or
 *    colors) can always mate.
 */
export function canEverMate(pos: Position, color: Color): boolean {
  const mine: { type: string; square: Square }[] = []
  const theirs: { type: string; square: Square }[] = []
  for (let sq = 0; sq < 64; sq++) {
    const piece = pos.board[sq]
    if (!piece || piece.type === 'k') continue
    ;(piece.color === color ? mine : theirs).push({ type: piece.type, square: sq })
  }

  if (mine.length === 0) return false
  if (mine.some((p) => p.type === 'p' || p.type === 'r' || p.type === 'q')) return true

  if (mine.length === 1 && mine[0].type === 'n') return theirs.length > 0

  if (mine.every((p) => p.type === 'b')) {
    const shade = isLightSquare(mine[0].square)
    if (mine.some((p) => isLightSquare(p.square) !== shade)) return true
    return theirs.some((p) => p.type !== 'b' || isLightSquare(p.square) !== shade)
  }
  return true // two or more minors including a knight
}
