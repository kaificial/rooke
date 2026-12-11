import { isAttacked } from './attacks'
import { fenChar, getPiece, pieceFromFenChar } from './pieces'
import { parseSquare, squareName } from './squares'
import {
  CASTLING_HI,
  CASTLING_LO,
  EP_FILE_HI,
  EP_FILE_LO,
  PIECE_HI,
  PIECE_LO,
  SIDE_HI,
  SIDE_LO,
  pieceKey,
} from './zobrist'
import { opposite } from './types'
import type { Color, Move, Piece, Square } from './types'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** Castling rights bitmask. */
export const WHITE_KINGSIDE = 1
export const WHITE_QUEENSIDE = 2
export const BLACK_KINGSIDE = 4
export const BLACK_QUEENSIDE = 8

// Moving from or to one of these squares revokes the matching rights, which
// covers king moves, rook moves and rooks being captured at home.
const RIGHTS_AFTER_TOUCHING: Record<number, number> = {
  60: ~(WHITE_KINGSIDE | WHITE_QUEENSIDE) & 15,
  63: ~WHITE_KINGSIDE & 15,
  56: ~WHITE_QUEENSIDE & 15,
  4: ~(BLACK_KINGSIDE | BLACK_QUEENSIDE) & 15,
  7: ~BLACK_KINGSIDE & 15,
  0: ~BLACK_QUEENSIDE & 15,
}

// [rook from, rook to] for each castling move, keyed by king destination.
const CASTLE_ROOK_MOVES: Record<number, readonly [Square, Square]> = {
  62: [63, 61],
  58: [56, 59],
  6: [7, 5],
  2: [0, 3],
}

interface Undo {
  /** The move that was made, or null for a null move. */
  move: Move | null
  castling: number
  epSquare: Square
  epHashed: boolean
  halfmove: number
  hashLo: number
  hashHi: number
}

/**
 * A chess position that can make and unmake moves in place.
 *
 * It trusts the moves it is given (they should come from `legalMoves`), which
 * keeps the search fast. Use `Game` when moves arrive from outside.
 */
export class Position {
  readonly board: (Piece | null)[] = new Array<Piece | null>(64).fill(null)
  turn: Color = 'w'
  castling = 0
  /** En passant target square, or -1 when there is none. */
  epSquare: Square = -1
  /** Whether the en passant file is part of the current hash (an enemy pawn could take). */
  private epHashed = false
  halfmove = 0
  fullmove = 1
  /** 64-bit Zobrist hash of the position, as two 32-bit halves. */
  hashLo = 0
  hashHi = 0

  private readonly kings: Record<Color, Square> = { w: -1, b: -1 }
  private readonly undoStack: Undo[] = []

  static fromFen(fen: string): Position {
    const pos = new Position()
    const [placement, turn, castling, ep, half, full] = fen.trim().split(/\s+/)
    const rows = placement?.split('/')
    if (!rows || rows.length !== 8) throw new Error(`Invalid FEN placement: "${fen}"`)

    rows.forEach((row, r) => {
      let c = 0
      for (const char of row) {
        if (/\d/.test(char)) {
          c += Number(char)
          continue
        }
        const piece = pieceFromFenChar(char)
        if (!piece || c > 7) throw new Error(`Invalid FEN placement: "${fen}"`)
        pos.board[r * 8 + c] = piece
        if (piece.type === 'k') pos.kings[piece.color] = r * 8 + c
        c++
      }
      if (c !== 8) throw new Error(`Invalid FEN placement: "${fen}"`)
    })
    if (pos.kings.w < 0 || pos.kings.b < 0) throw new Error(`FEN is missing a king: "${fen}"`)

    pos.turn = turn === 'b' ? 'b' : 'w'
    if (castling?.includes('K')) pos.castling |= WHITE_KINGSIDE
    if (castling?.includes('Q')) pos.castling |= WHITE_QUEENSIDE
    if (castling?.includes('k')) pos.castling |= BLACK_KINGSIDE
    if (castling?.includes('q')) pos.castling |= BLACK_QUEENSIDE
    pos.castling &= pos.plausibleCastlingRights()
    pos.epSquare = ep && ep !== '-' ? parseSquare(ep) : -1
    if (!pos.plausibleEpSquare()) pos.epSquare = -1
    pos.halfmove = Number(half) || 0
    pos.fullmove = Number(full) || 1
    pos.recomputeHash()
    return pos
  }

  /** Rights a FEN may claim: only where the king and that rook still stand on their home squares. */
  private plausibleCastlingRights(): number {
    const at = (sq: Square, char: string) => {
      const p = this.board[sq]
      return p !== null && fenChar(p) === char
    }
    let rights = 0
    if (at(60, 'K') && at(63, 'R')) rights |= WHITE_KINGSIDE
    if (at(60, 'K') && at(56, 'R')) rights |= WHITE_QUEENSIDE
    if (at(4, 'k') && at(7, 'r')) rights |= BLACK_KINGSIDE
    if (at(4, 'k') && at(0, 'r')) rights |= BLACK_QUEENSIDE
    return rights
  }

  /**
   * An en passant square from a FEN only makes sense on the right rank, empty,
   * with the pawn that just double-pushed standing in front of it. Anything
   * else would let the move generator invent captures.
   */
  private plausibleEpSquare(): boolean {
    const sq = this.epSquare
    if (sq < 0 || sq > 63) return false
    const row = sq >> 3
    const pusher = this.turn === 'w' ? 'b' : 'w'
    if (row !== (this.turn === 'w' ? 2 : 5)) return false
    const pawnSquare = sq + (this.turn === 'w' ? 8 : -8)
    const origin = sq + (this.turn === 'w' ? -8 : 8)
    const pawn = this.board[pawnSquare]
    return !this.board[sq] && !this.board[origin] && pawn?.type === 'p' && pawn.color === pusher
  }

  static start(): Position {
    return Position.fromFen(START_FEN)
  }

  toFen(): string {
    const rows: string[] = []
    for (let r = 0; r < 8; r++) {
      let row = ''
      let empty = 0
      for (let c = 0; c < 8; c++) {
        const piece = this.board[r * 8 + c]
        if (!piece) {
          empty++
          continue
        }
        if (empty) row += empty
        empty = 0
        row += fenChar(piece)
      }
      if (empty) row += empty
      rows.push(row)
    }

    let rights = ''
    if (this.castling & WHITE_KINGSIDE) rights += 'K'
    if (this.castling & WHITE_QUEENSIDE) rights += 'Q'
    if (this.castling & BLACK_KINGSIDE) rights += 'k'
    if (this.castling & BLACK_QUEENSIDE) rights += 'q'

    const ep = this.epSquare >= 0 ? squareName(this.epSquare) : '-'
    return `${rows.join('/')} ${this.turn} ${rights || '-'} ${ep} ${this.halfmove} ${this.fullmove}`
  }

  /** Rebuilds the hash from scratch. Used on load and by tests to check the incremental updates. */
  recomputeHash(): void {
    let lo = 0
    let hi = 0
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.board[sq]
      if (!piece) continue
      const index = pieceKey(piece.type, piece.color, sq)
      lo ^= PIECE_LO[index]
      hi ^= PIECE_HI[index]
    }
    if (this.turn === 'b') {
      lo ^= SIDE_LO
      hi ^= SIDE_HI
    }
    lo ^= CASTLING_LO[this.castling]
    hi ^= CASTLING_HI[this.castling]
    this.epHashed = this.epSquare >= 0 && this.epPawnAdjacent()
    if (this.epHashed) {
      lo ^= EP_FILE_LO[this.epSquare & 7]
      hi ^= EP_FILE_HI[this.epSquare & 7]
    }
    this.hashLo = lo
    this.hashHi = hi
  }

  /** Copy of the position without its undo history. */
  clone(): Position {
    return Position.fromFen(this.toFen())
  }

  pieceAt(sq: Square): Piece | null {
    return this.board[sq]
  }

  kingSquare(color: Color): Square {
    return this.kings[color]
  }

  isAttackedBy(sq: Square, by: Color): boolean {
    return isAttacked(this.board, sq, by)
  }

  inCheck(color: Color = this.turn): boolean {
    return isAttacked(this.board, this.kings[color], opposite(color))
  }

  /**
   * Identity of the position for repetition detection (FIDE 9.2): placement,
   * side to move, castling rights, and the en passant square only when an en
   * passant capture is actually legal, since only then are the possible moves
   * different.
   */
  key(): string {
    const [placement, turn, rights] = this.toFen().split(' ')
    return `${placement} ${turn} ${rights} ${this.epCaptureLegal() ? this.epSquare : '-'}`
  }

  /**
   * Squares of the side to move's pawns that stand next to the pawn that just
   * double-pushed, i.e. one row "behind" the target square from the mover's
   * point of view. -1 for each side where there is none.
   */
  private epCapturers(): [Square, Square] {
    const found: [Square, Square] = [-1, -1]
    if (this.epSquare < 0) return found
    const row = (this.epSquare >> 3) + (this.turn === 'w' ? 1 : -1)
    const col = this.epSquare & 7
    ;[col - 1, col + 1].forEach((c, i) => {
      if (c < 0 || c > 7) return
      const p = this.board[row * 8 + c]
      if (p && p.type === 'p' && p.color === this.turn) found[i] = row * 8 + c
    })
    return found
  }

  /** Cheap test used for hashing: could an en passant capture be pseudo-legal at all? */
  private epPawnAdjacent(): boolean {
    const [a, b] = this.epCapturers()
    return a >= 0 || b >= 0
  }

  /** Exact test: is there an en passant capture that doesn't leave the king in check? */
  epCaptureLegal(): boolean {
    for (const from of this.epCapturers()) {
      if (from < 0) continue
      const color = this.turn
      this.makeMove({ from, to: this.epSquare, piece: 'p', captured: 'p', enPassant: true })
      const legal = !this.inCheck(color)
      this.unmakeMove()
      if (legal) return true
    }
    return false
  }

  makeMove(move: Move): void {
    const color = this.turn
    const them = opposite(color)

    this.undoStack.push({
      move,
      castling: this.castling,
      epSquare: this.epSquare,
      epHashed: this.epHashed,
      halfmove: this.halfmove,
      hashLo: this.hashLo,
      hashHi: this.hashHi,
    })

    let lo = this.hashLo
    let hi = this.hashHi

    const moving = this.board[move.from]!
    this.board[move.from] = null
    let key = pieceKey(moving.type, color, move.from)
    lo ^= PIECE_LO[key]
    hi ^= PIECE_HI[key]

    if (move.enPassant) {
      const capturedSquare = move.to + (color === 'w' ? 8 : -8)
      this.board[capturedSquare] = null
      key = pieceKey('p', them, capturedSquare)
      lo ^= PIECE_LO[key]
      hi ^= PIECE_HI[key]
    } else if (move.captured) {
      key = pieceKey(move.captured, them, move.to)
      lo ^= PIECE_LO[key]
      hi ^= PIECE_HI[key]
    }

    const placed = move.promotion ? getPiece(move.promotion, color) : moving
    this.board[move.to] = placed
    key = pieceKey(placed.type, color, move.to)
    lo ^= PIECE_LO[key]
    hi ^= PIECE_HI[key]

    if (move.castle) {
      const [rookFrom, rookTo] = CASTLE_ROOK_MOVES[move.to]
      this.board[rookTo] = this.board[rookFrom]
      this.board[rookFrom] = null
      key = pieceKey('r', color, rookFrom)
      lo ^= PIECE_LO[key]
      hi ^= PIECE_HI[key]
      key = pieceKey('r', color, rookTo)
      lo ^= PIECE_LO[key]
      hi ^= PIECE_HI[key]
    }

    if (move.piece === 'k') this.kings[color] = move.to

    const rights = this.castling & (RIGHTS_AFTER_TOUCHING[move.from] ?? 15) & (RIGHTS_AFTER_TOUCHING[move.to] ?? 15)
    lo ^= CASTLING_LO[this.castling] ^ CASTLING_LO[rights]
    hi ^= CASTLING_HI[this.castling] ^ CASTLING_HI[rights]
    this.castling = rights

    // The en passant file only enters the hash when an enemy pawn could take,
    // so two positions that offer the same moves hash the same.
    if (this.epSquare >= 0 && this.epHashed) {
      lo ^= EP_FILE_LO[this.epSquare & 7]
      hi ^= EP_FILE_HI[this.epSquare & 7]
    }
    this.halfmove = move.piece === 'p' || move.captured ? 0 : this.halfmove + 1
    if (color === 'b') this.fullmove++
    this.turn = them
    this.epSquare = move.doublePush ? (move.from + move.to) >> 1 : -1
    this.epHashed = this.epSquare >= 0 && this.epPawnAdjacent()
    if (this.epHashed) {
      lo ^= EP_FILE_LO[this.epSquare & 7]
      hi ^= EP_FILE_HI[this.epSquare & 7]
    }
    this.hashLo = lo ^ SIDE_LO
    this.hashHi = hi ^ SIDE_HI
  }

  /** Passes the turn without moving, for null-move pruning in the search. */
  makeNullMove(): void {
    this.undoStack.push({
      move: null,
      castling: this.castling,
      epSquare: this.epSquare,
      epHashed: this.epHashed,
      halfmove: this.halfmove,
      hashLo: this.hashLo,
      hashHi: this.hashHi,
    })
    let lo = this.hashLo ^ SIDE_LO
    let hi = this.hashHi ^ SIDE_HI
    if (this.epHashed) {
      lo ^= EP_FILE_LO[this.epSquare & 7]
      hi ^= EP_FILE_HI[this.epSquare & 7]
    }
    this.epSquare = -1
    this.epHashed = false
    this.hashLo = lo
    this.hashHi = hi
    this.halfmove++
    if (this.turn === 'b') this.fullmove++
    this.turn = opposite(this.turn)
  }

  unmakeMove(): void {
    const undo = this.undoStack.pop()
    if (!undo) throw new Error('unmakeMove: nothing to undo')
    const { move } = undo

    this.turn = opposite(this.turn)
    const color = this.turn
    const them = opposite(color)
    if (color === 'b') this.fullmove--

    this.castling = undo.castling
    this.epSquare = undo.epSquare
    this.epHashed = undo.epHashed
    this.halfmove = undo.halfmove
    this.hashLo = undo.hashLo
    this.hashHi = undo.hashHi
    if (!move) return // a null move changed nothing else

    this.board[move.from] = getPiece(move.piece, color)
    this.board[move.to] = null

    if (move.enPassant) {
      this.board[move.to + (color === 'w' ? 8 : -8)] = getPiece('p', them)
    } else if (move.captured) {
      this.board[move.to] = getPiece(move.captured, them)
    }

    if (move.castle) {
      const [rookFrom, rookTo] = CASTLE_ROOK_MOVES[move.to]
      this.board[rookFrom] = this.board[rookTo]
      this.board[rookTo] = null
    }

    if (move.piece === 'k') this.kings[color] = move.from
  }
}
