/**
 * The engine's own board: the same chess as `core/Position`, built for speed.
 *
 * `core/` is the rules authority for the game and the UI, and it is written to
 * be easy to read: pieces are objects and moves are objects. A search visits
 * millions of positions, so here everything is a typed array and a move is a
 * single integer. Nothing is allocated while searching.
 *
 * Squares use the same numbering as core (a8 = 0 ... h1 = 63) and the hash
 * uses core's Zobrist keys with the same en passant rule, so the hashes match
 * `Position.hashLo/hashHi` exactly and the game's history can be handed in for
 * repetition detection. A test holds the two implementations to the same perft
 * counts and hashes.
 */
import type { Position } from '../core'
import {
  CASTLING_HI,
  CASTLING_LO,
  EP_FILE_HI,
  EP_FILE_LO,
  PIECE_HI,
  PIECE_LO,
  SIDE_HI,
  SIDE_LO,
} from '../core/zobrist'
import { EG_TABLE, MG_TABLE, PHASE_INC } from './pst'

// ---- piece codes -------------------------------------------------------------
// type 1..6 = pawn, knight, bishop, rook, queen, king; black adds 8.

export const PAWN = 1
export const KNIGHT = 2
export const BISHOP = 3
export const ROOK = 4
export const QUEEN = 5
export const KING = 6
export const WHITE = 0
export const BLACK = 1

export const pieceType = (code: number): number => code & 7
export const pieceColor = (code: number): number => code >> 3
export const makePiece = (type: number, color: number): number => type | (color << 3)

const TYPE_CHARS = ' pnbrqk'

// ---- moves -------------------------------------------------------------------
// bits 0-5 from, 6-11 to, 12-14 promotion type, 15-16 flag. 0 is "no move".

export const FLAG_NONE = 0
export const FLAG_EP = 1
export const FLAG_CASTLE = 2
export const FLAG_DOUBLE = 3

export const encodeMove = (from: number, to: number, promo = 0, flag = 0): number =>
  from | (to << 6) | (promo << 12) | (flag << 15)
export const moveFrom = (m: number): number => m & 63
export const moveTo = (m: number): number => (m >> 6) & 63
export const movePromo = (m: number): number => (m >> 12) & 7
export const moveFlag = (m: number): number => (m >> 15) & 3

const FILES = 'abcdefgh'
const squareText = (sq: number) => FILES[sq & 7] + (8 - (sq >> 3))

export function moveToUci(m: number): string {
  const promo = movePromo(m)
  return squareText(moveFrom(m)) + squareText(moveTo(m)) + (promo ? TYPE_CHARS[promo] : '')
}

// ---- precomputed tables -------------------------------------------------------

const KNIGHT_DELTAS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]
const KING_DELTAS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]
// Directions 0-3 are orthogonal (rook), 4-7 diagonal (bishop).
const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]

function stepTable(deltas: number[][]): { list: Int8Array; count: Uint8Array } {
  const list = new Int8Array(64 * 8)
  const count = new Uint8Array(64)
  for (let sq = 0; sq < 64; sq++) {
    const r = sq >> 3
    const c = sq & 7
    for (const [dr, dc] of deltas) {
      const rr = r + dr
      const cc = c + dc
      if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue
      list[sq * 8 + count[sq]++] = rr * 8 + cc
    }
  }
  return { list, count }
}

export const KNIGHT_TABLE = stepTable(KNIGHT_DELTAS)
export const KING_TABLE = stepTable(KING_DELTAS)

/** RAYS[(dir * 64 + sq) * 8 + k] is the k-th square from sq in direction dir; RAY_LEN gives how many. */
export const RAYS = new Int8Array(8 * 64 * 8)
export const RAY_LEN = new Uint8Array(8 * 64)
for (let d = 0; d < 8; d++) {
  const [dr, dc] = DIRECTIONS[d]
  for (let sq = 0; sq < 64; sq++) {
    let r = (sq >> 3) + dr
    let c = (sq & 7) + dc
    let n = 0
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      RAYS[(d * 64 + sq) * 8 + n++] = r * 8 + c
      r += dr
      c += dc
    }
    RAY_LEN[d * 64 + sq] = n
  }
}

const WHITE_KINGSIDE = 1
const WHITE_QUEENSIDE = 2
const BLACK_KINGSIDE = 4
const BLACK_QUEENSIDE = 8

/** Castling rights that survive a move from or to each square. */
const CASTLE_MASK = new Uint8Array(64).fill(15)
CASTLE_MASK[60] &= ~(WHITE_KINGSIDE | WHITE_QUEENSIDE)
CASTLE_MASK[63] &= ~WHITE_KINGSIDE
CASTLE_MASK[56] &= ~WHITE_QUEENSIDE
CASTLE_MASK[4] &= ~(BLACK_KINGSIDE | BLACK_QUEENSIDE)
CASTLE_MASK[7] &= ~BLACK_KINGSIDE
CASTLE_MASK[0] &= ~BLACK_QUEENSIDE

/** Zobrist index for a piece code on a square, matching core's pieceKey. */
const zKey = (code: number, sq: number) => (((code & 7) - 1) * 2 + (code >> 3)) * 64 + sq

const STACK = 1024

/** Centipawn values used by SEE and move ordering (not by the evaluation, which uses PST_*). */
export const SEE_VALUE = new Int32Array([0, 100, 320, 330, 500, 950, 20000, 0])

export class Board {
  readonly sq = new Int8Array(64)
  side = WHITE
  castling = 0
  ep = -1
  halfmove = 0
  hashLo = 0
  hashHi = 0
  /** Whether the en passant file is in the hash (an enemy pawn stands ready to take). */
  private epHashed = false
  readonly king = new Int8Array(2)

  /** Material plus piece-square, per color, kept up to date move by move. */
  readonly mg = new Int32Array(2)
  readonly eg = new Int32Array(2)
  phase = 0
  /** Count of each piece code on the board, for material-only questions. */
  readonly count = new Uint8Array(16)

  // Undo stack.
  private sp = 0
  private readonly uMove = new Int32Array(STACK)
  private readonly uCaptured = new Int8Array(STACK)
  private readonly uCastling = new Uint8Array(STACK)
  private readonly uEp = new Int8Array(STACK)
  private readonly uEpHashed = new Uint8Array(STACK)
  private readonly uHalf = new Int16Array(STACK)
  private readonly uHashLo = new Int32Array(STACK)
  private readonly uHashHi = new Int32Array(STACK)

  /**
   * Hashes of positions before the current one: first the game history, then
   * the search path. Used for repetition detection.
   */
  readonly repLo = new Int32Array(STACK + 1024)
  readonly repHi = new Int32Array(STACK + 1024)
  repCount = 0

  static fromPosition(pos: Position): Board {
    return Board.fromFen(pos.toFen())
  }

  static fromFen(fen: string): Board {
    const b = new Board()
    const [placement, turn, castling, ep, half] = fen.trim().split(/\s+/)
    let sq = 0
    for (const ch of placement) {
      if (ch === '/') continue
      if (/\d/.test(ch)) {
        sq += Number(ch)
        continue
      }
      const type = TYPE_CHARS.indexOf(ch.toLowerCase())
      const color = ch === ch.toLowerCase() ? BLACK : WHITE
      b.put(makePiece(type, color), sq++)
    }
    b.side = turn === 'b' ? BLACK : WHITE
    for (const [ch, bit] of [['K', 1], ['Q', 2], ['k', 4], ['q', 8]] as const) if (castling?.includes(ch)) b.castling |= bit
    b.ep = ep && ep !== '-' ? FILES.indexOf(ep[0]) + (8 - Number(ep[1])) * 8 : -1
    b.halfmove = Number(half) || 0
    b.recomputeHash()
    return b
  }

  private put(code: number, sq: number): void {
    this.sq[sq] = code
    const color = code >> 3
    this.mg[color] += MG_TABLE[code * 64 + sq]
    this.eg[color] += EG_TABLE[code * 64 + sq]
    this.phase += PHASE_INC[code & 7]
    this.count[code]++
    if ((code & 7) === KING) this.king[color] = sq
  }

  recomputeHash(): void {
    let lo = 0
    let hi = 0
    for (let s = 0; s < 64; s++) {
      const code = this.sq[s]
      if (!code) continue
      lo ^= PIECE_LO[zKey(code, s)]
      hi ^= PIECE_HI[zKey(code, s)]
    }
    if (this.side === BLACK) {
      lo ^= SIDE_LO
      hi ^= SIDE_HI
    }
    lo ^= CASTLING_LO[this.castling]
    hi ^= CASTLING_HI[this.castling]
    this.epHashed = this.ep >= 0 && this.epPawnAdjacent()
    if (this.epHashed) {
      lo ^= EP_FILE_LO[this.ep & 7]
      hi ^= EP_FILE_HI[this.ep & 7]
    }
    this.hashLo = lo
    this.hashHi = hi
  }

  /** Is there a pawn of the side to move next to the pawn that just double-pushed? */
  private epPawnAdjacent(): boolean {
    const row = (this.ep >> 3) + (this.side === WHITE ? 1 : -1)
    const col = this.ep & 7
    const pawn = makePiece(PAWN, this.side)
    return (col > 0 && this.sq[row * 8 + col - 1] === pawn) || (col < 7 && this.sq[row * 8 + col + 1] === pawn)
  }

  /** Adds the game's earlier position hashes (flat [lo, hi, ...] pairs) for repetition checks. */
  setHistory(history: readonly number[]): void {
    this.repCount = 0
    // Only the last 100 plies can ever repeat (any capture or pawn move resets the count).
    const start = Math.max(0, history.length - 2 * 200)
    for (let i = start; i + 1 < history.length; i += 2) {
      this.repLo[this.repCount] = history[i]
      this.repHi[this.repCount] = history[i + 1]
      this.repCount++
    }
  }

  /** Has the current position occurred before, since the last irreversible move? */
  isRepetition(): boolean {
    const lo = this.hashLo
    const hi = this.hashHi
    const stop = Math.max(0, this.repCount - this.halfmove)
    for (let i = this.repCount - 2; i >= stop; i -= 2) {
      if (this.repLo[i] === lo && this.repHi[i] === hi) return true
    }
    return false
  }

  // ---- attacks ---------------------------------------------------------------

  /** Is `s` attacked by any piece of color `by`? */
  isAttacked(s: number, by: number): boolean {
    const board = this.sq
    const row = s >> 3
    const col = s & 7

    // Pawns: a white pawn attacking s stands one row below it (row + 1).
    const pawn = makePiece(PAWN, by)
    const pr = by === WHITE ? row + 1 : row - 1
    if (pr >= 0 && pr < 8) {
      if (col > 0 && board[pr * 8 + col - 1] === pawn) return true
      if (col < 7 && board[pr * 8 + col + 1] === pawn) return true
    }

    const knight = makePiece(KNIGHT, by)
    for (let i = s * 8, end = i + KNIGHT_TABLE.count[s]; i < end; i++) if (board[KNIGHT_TABLE.list[i]] === knight) return true

    const king = makePiece(KING, by)
    for (let i = s * 8, end = i + KING_TABLE.count[s]; i < end; i++) if (board[KING_TABLE.list[i]] === king) return true

    const rook = makePiece(ROOK, by)
    const bishop = makePiece(BISHOP, by)
    const queen = makePiece(QUEEN, by)
    for (let d = 0; d < 8; d++) {
      const slider = d < 4 ? rook : bishop
      const base = (d * 64 + s) * 8
      for (let k = 0, n = RAY_LEN[d * 64 + s]; k < n; k++) {
        const p = board[RAYS[base + k]]
        if (p) {
          if (p === slider || p === queen) return true
          break
        }
      }
    }
    return false
  }

  inCheck(): boolean {
    return this.isAttacked(this.king[this.side], this.side ^ 1)
  }

  // ---- move generation -------------------------------------------------------

  /**
   * Writes pseudo-legal moves into `out` starting at `start` and returns the new end.
   * With `noisy`, only captures and promotions (queen promotions also when quiet).
   */
  generate(out: Int32Array, start: number, noisy: boolean): number {
    const board = this.sq
    const us = this.side
    let n = start

    for (let from = 0; from < 64; from++) {
      const code = board[from]
      if (!code || code >> 3 !== us) continue
      const type = code & 7

      if (type === PAWN) {
        n = this.generatePawn(out, n, from, noisy)
      } else if (type === KNIGHT || type === KING) {
        const table = type === KNIGHT ? KNIGHT_TABLE : KING_TABLE
        for (let i = from * 8, end = i + table.count[from]; i < end; i++) {
          const to = table.list[i]
          const t = board[to]
          if (t ? t >> 3 !== us : !noisy) out[n++] = from | (to << 6)
        }
        if (type === KING && !noisy && this.castling) n = this.generateCastling(out, n, from)
      } else {
        const d0 = type === BISHOP ? 4 : 0
        const d1 = type === ROOK ? 4 : 8
        for (let d = d0; d < d1; d++) {
          const base = (d * 64 + from) * 8
          for (let k = 0, len = RAY_LEN[d * 64 + from]; k < len; k++) {
            const to = RAYS[base + k]
            const t = board[to]
            if (t) {
              if (t >> 3 !== us) out[n++] = from | (to << 6)
              break
            }
            if (!noisy) out[n++] = from | (to << 6)
          }
        }
      }
    }
    return n
  }

  private generatePawn(out: Int32Array, start: number, from: number, noisy: boolean): number {
    const board = this.sq
    const us = this.side
    let n = start
    const row = from >> 3
    const col = from & 7
    const forward = us === WHITE ? -8 : 8
    const lastRow = us === WHITE ? 1 : 6 // the row before promotion
    const startRow = us === WHITE ? 6 : 1
    const to = from + forward

    const add = (target: number) => {
      if (row === lastRow) {
        out[n++] = from | (target << 6) | (QUEEN << 12)
        if (!noisy || board[target]) {
          out[n++] = from | (target << 6) | (KNIGHT << 12)
          out[n++] = from | (target << 6) | (ROOK << 12)
          out[n++] = from | (target << 6) | (BISHOP << 12)
        }
      } else {
        out[n++] = from | (target << 6)
      }
    }

    if (!board[to]) {
      if (!noisy || row === lastRow) add(to)
      if (!noisy && row === startRow && !board[to + forward]) out[n++] = from | ((to + forward) << 6) | (FLAG_DOUBLE << 15)
    }
    for (let dc = -1; dc <= 1; dc += 2) {
      const c = col + dc
      if (c < 0 || c > 7) continue
      const target = to + dc
      const t = board[target]
      if (t && t >> 3 !== us) add(target)
      else if (target === this.ep && !t) out[n++] = from | (target << 6) | (FLAG_EP << 15)
    }
    return n
  }

  private generateCastling(out: Int32Array, start: number, from: number): number {
    const board = this.sq
    const us = this.side
    const them = us ^ 1
    let n = start
    if (us === WHITE) {
      if (from !== 60) return n
      if (this.castling & WHITE_KINGSIDE && board[63] === makePiece(ROOK, WHITE) && !board[61] && !board[62] &&
        !this.isAttacked(60, them) && !this.isAttacked(61, them) && !this.isAttacked(62, them)) {
        out[n++] = encodeMove(60, 62, 0, FLAG_CASTLE)
      }
      if (this.castling & WHITE_QUEENSIDE && board[56] === makePiece(ROOK, WHITE) && !board[57] && !board[58] && !board[59] &&
        !this.isAttacked(60, them) && !this.isAttacked(59, them) && !this.isAttacked(58, them)) {
        out[n++] = encodeMove(60, 58, 0, FLAG_CASTLE)
      }
    } else {
      if (from !== 4) return n
      if (this.castling & BLACK_KINGSIDE && board[7] === makePiece(ROOK, BLACK) && !board[5] && !board[6] &&
        !this.isAttacked(4, them) && !this.isAttacked(5, them) && !this.isAttacked(6, them)) {
        out[n++] = encodeMove(4, 6, 0, FLAG_CASTLE)
      }
      if (this.castling & BLACK_QUEENSIDE && board[0] === makePiece(ROOK, BLACK) && !board[1] && !board[2] && !board[3] &&
        !this.isAttacked(4, them) && !this.isAttacked(3, them) && !this.isAttacked(2, them)) {
        out[n++] = encodeMove(4, 2, 0, FLAG_CASTLE)
      }
    }
    return n
  }

  // ---- make / unmake ---------------------------------------------------------

  private remove(sq: number): void {
    const code = this.sq[sq]
    const color = code >> 3
    this.sq[sq] = 0
    this.mg[color] -= MG_TABLE[code * 64 + sq]
    this.eg[color] -= EG_TABLE[code * 64 + sq]
    this.phase -= PHASE_INC[code & 7]
    this.count[code]--
    const k = zKey(code, sq)
    this.hashLo ^= PIECE_LO[k]
    this.hashHi ^= PIECE_HI[k]
  }

  private add(code: number, sq: number): void {
    const color = code >> 3
    this.sq[sq] = code
    this.mg[color] += MG_TABLE[code * 64 + sq]
    this.eg[color] += EG_TABLE[code * 64 + sq]
    this.phase += PHASE_INC[code & 7]
    this.count[code]++
    const k = zKey(code, sq)
    this.hashLo ^= PIECE_LO[k]
    this.hashHi ^= PIECE_HI[k]
  }

  /**
   * Makes a pseudo-legal move. Returns false (and leaves the move made, so
   * call `unmake` either way) if it leaves the mover's king in check.
   */
  make(m: number): boolean {
    const from = m & 63
    const to = (m >> 6) & 63
    const promo = (m >> 12) & 7
    const flag = (m >> 15) & 3
    const us = this.side
    const code = this.sq[from]

    const sp = this.sp++
    this.uMove[sp] = m
    this.uCastling[sp] = this.castling
    this.uEp[sp] = this.ep
    this.uEpHashed[sp] = this.epHashed ? 1 : 0
    this.uHalf[sp] = this.halfmove
    this.uHashLo[sp] = this.hashLo
    this.uHashHi[sp] = this.hashHi
    this.repLo[this.repCount] = this.hashLo
    this.repHi[this.repCount] = this.hashHi
    this.repCount++

    let captured = 0
    if (flag === FLAG_EP) {
      const victim = to + (us === WHITE ? 8 : -8)
      captured = this.sq[victim]
      this.remove(victim)
    } else if (this.sq[to]) {
      captured = this.sq[to]
      this.remove(to)
    }
    this.uCaptured[sp] = captured

    this.remove(from)
    this.add(promo ? makePiece(promo, us) : code, to)

    if (flag === FLAG_CASTLE) {
      if (to === 62) { this.remove(63); this.add(makePiece(ROOK, WHITE), 61) }
      else if (to === 58) { this.remove(56); this.add(makePiece(ROOK, WHITE), 59) }
      else if (to === 6) { this.remove(7); this.add(makePiece(ROOK, BLACK), 5) }
      else { this.remove(0); this.add(makePiece(ROOK, BLACK), 3) }
    }
    if ((code & 7) === KING) this.king[us] = to

    const rights = this.castling & CASTLE_MASK[from] & CASTLE_MASK[to]
    this.hashLo ^= CASTLING_LO[this.castling] ^ CASTLING_LO[rights]
    this.hashHi ^= CASTLING_HI[this.castling] ^ CASTLING_HI[rights]
    this.castling = rights

    if (this.epHashed) {
      this.hashLo ^= EP_FILE_LO[this.ep & 7]
      this.hashHi ^= EP_FILE_HI[this.ep & 7]
    }
    this.halfmove = (code & 7) === PAWN || captured ? 0 : this.halfmove + 1
    this.side = us ^ 1
    this.hashLo ^= SIDE_LO
    this.hashHi ^= SIDE_HI
    this.ep = flag === FLAG_DOUBLE ? (from + to) >> 1 : -1
    this.epHashed = this.ep >= 0 && this.epPawnAdjacent()
    if (this.epHashed) {
      this.hashLo ^= EP_FILE_LO[this.ep & 7]
      this.hashHi ^= EP_FILE_HI[this.ep & 7]
    }

    return !this.isAttacked(this.king[us], us ^ 1)
  }

  unmake(): void {
    const sp = --this.sp
    const m = this.uMove[sp]
    const from = m & 63
    const to = (m >> 6) & 63
    const promo = (m >> 12) & 7
    const flag = (m >> 15) & 3
    this.side ^= 1
    const us = this.side
    this.repCount--

    const moved = this.sq[to]
    this.remove(to)
    this.add(promo ? makePiece(PAWN, us) : moved, from)

    const captured = this.uCaptured[sp]
    if (captured) this.add(captured, flag === FLAG_EP ? to + (us === WHITE ? 8 : -8) : to)

    if (flag === FLAG_CASTLE) {
      if (to === 62) { this.remove(61); this.add(makePiece(ROOK, WHITE), 63) }
      else if (to === 58) { this.remove(59); this.add(makePiece(ROOK, WHITE), 56) }
      else if (to === 6) { this.remove(5); this.add(makePiece(ROOK, BLACK), 7) }
      else { this.remove(3); this.add(makePiece(ROOK, BLACK), 0) }
    }
    if ((moved & 7) === KING) this.king[us] = from

    this.castling = this.uCastling[sp]
    this.ep = this.uEp[sp]
    this.epHashed = this.uEpHashed[sp] === 1
    this.halfmove = this.uHalf[sp]
    this.hashLo = this.uHashLo[sp]
    this.hashHi = this.uHashHi[sp]
  }

  /** Passes the turn, for null-move pruning. */
  makeNull(): void {
    const sp = this.sp++
    this.uMove[sp] = 0
    this.uCastling[sp] = this.castling
    this.uEp[sp] = this.ep
    this.uEpHashed[sp] = this.epHashed ? 1 : 0
    this.uHalf[sp] = this.halfmove
    this.uHashLo[sp] = this.hashLo
    this.uHashHi[sp] = this.hashHi
    this.repLo[this.repCount] = this.hashLo
    this.repHi[this.repCount] = this.hashHi
    this.repCount++
    if (this.epHashed) {
      this.hashLo ^= EP_FILE_LO[this.ep & 7]
      this.hashHi ^= EP_FILE_HI[this.ep & 7]
    }
    this.ep = -1
    this.epHashed = false
    this.halfmove++
    this.side ^= 1
    this.hashLo ^= SIDE_LO
    this.hashHi ^= SIDE_HI
  }

  unmakeNull(): void {
    const sp = --this.sp
    this.side ^= 1
    this.repCount--
    this.ep = this.uEp[sp]
    this.epHashed = this.uEpHashed[sp] === 1
    this.halfmove = this.uHalf[sp]
    this.hashLo = this.uHashLo[sp]
    this.hashHi = this.uHashHi[sp]
  }

  /** The piece a move would capture (0 for none). En passant captures a pawn. */
  capturedBy(m: number): number {
    if (((m >> 15) & 3) === FLAG_EP) return makePiece(PAWN, this.side ^ 1)
    return this.sq[(m >> 6) & 63]
  }

  /** Does the side have anything besides pawns and the king? Null moves are unsafe without it (zugzwang). */
  hasNonPawnMaterial(color: number): boolean {
    const o = color << 3
    return this.count[o + KNIGHT] + this.count[o + BISHOP] + this.count[o + ROOK] + this.count[o + QUEEN] > 0
  }

  // ---- static exchange evaluation ---------------------------------------------

  /** The square of the least valuable piece of `color` attacking `s`, or -1. */
  private leastAttacker(s: number, color: number): number {
    const board = this.sq
    const row = s >> 3
    const col = s & 7
    const pawn = makePiece(PAWN, color)
    const pr = color === WHITE ? row + 1 : row - 1
    if (pr >= 0 && pr < 8) {
      if (col > 0 && board[pr * 8 + col - 1] === pawn) return pr * 8 + col - 1
      if (col < 7 && board[pr * 8 + col + 1] === pawn) return pr * 8 + col + 1
    }
    const knight = makePiece(KNIGHT, color)
    for (let i = s * 8, end = i + KNIGHT_TABLE.count[s]; i < end; i++) if (board[KNIGHT_TABLE.list[i]] === knight) return KNIGHT_TABLE.list[i]

    // Sliders: find the cheapest one with a clear line.
    let best = -1
    let bestValue = 1 << 30
    for (let d = 0; d < 8; d++) {
      const base = (d * 64 + s) * 8
      for (let k = 0, n = RAY_LEN[d * 64 + s]; k < n; k++) {
        const t = RAYS[base + k]
        const p = board[t]
        if (!p) continue
        if (p >> 3 === color) {
          const type = p & 7
          if (type === QUEEN || (d < 4 ? type === ROOK : type === BISHOP)) {
            if (SEE_VALUE[type] < bestValue) {
              bestValue = SEE_VALUE[type]
              best = t
            }
          }
        }
        break
      }
    }
    if (best >= 0) return best
    const king = makePiece(KING, color)
    for (let i = s * 8, end = i + KING_TABLE.count[s]; i < end; i++) if (board[KING_TABLE.list[i]] === king) return KING_TABLE.list[i]
    return -1
  }

  private readonly seeGain = new Int32Array(40)
  private readonly seeSquares = new Int8Array(40)
  private readonly seeCodes = new Int8Array(40)

  /**
   * Static exchange evaluation: the material balance, for the mover, of the
   * sequence of captures on the destination square when each side always
   * recaptures with its cheapest piece and may stop whenever it likes.
   * Pins are ignored. Pieces are lifted off the board while it works and put
   * back at the end.
   */
  see(m: number): number {
    const from = m & 63
    const to = (m >> 6) & 63
    const flag = (m >> 15) & 3
    const promo = (m >> 12) & 7
    const board = this.sq
    if (flag === FLAG_CASTLE) return 0

    let lifted = 0
    const lift = (s: number) => {
      this.seeSquares[lifted] = s
      this.seeCodes[lifted] = board[s]
      lifted++
      board[s] = 0
    }

    const gain = this.seeGain
    let depth = 0
    const target = flag === FLAG_EP ? PAWN : board[to] & 7
    gain[0] = SEE_VALUE[target] + (promo ? SEE_VALUE[promo] - SEE_VALUE[PAWN] : 0)
    let onSquare = promo || (board[from] & 7)
    if (flag === FLAG_EP) lift(to + (this.side === WHITE ? 8 : -8))
    lift(from)
    let color = this.side ^ 1

    for (;;) {
      const attacker = this.leastAttacker(to, color)
      if (attacker < 0) break
      depth++
      gain[depth] = SEE_VALUE[onSquare] - gain[depth - 1]
      // Neither side would continue a sequence that can only lose: prune early.
      if (Math.max(-gain[depth - 1], gain[depth]) < 0) break
      onSquare = board[attacker] & 7
      lift(attacker)
      color ^= 1
    }
    // Each side may decline to recapture, so fold the sequence back from the end.
    for (; depth > 0; depth--) gain[depth - 1] = -Math.max(-gain[depth - 1], gain[depth])

    for (let i = lifted - 1; i >= 0; i--) board[this.seeSquares[i]] = this.seeCodes[i]
    return gain[0]
  }
}

/** Legal moves of a board, for tests and tools. */
export function boardLegalMoves(b: Board): number[] {
  const buf = new Int32Array(256)
  const n = b.generate(buf, 0, false)
  const legal: number[] = []
  for (let i = 0; i < n; i++) {
    if (b.make(buf[i])) legal.push(buf[i])
    b.unmake()
  }
  return legal
}

export function boardPerft(b: Board, depth: number, buffers: Int32Array[] = []): number {
  const buf = (buffers[depth] ??= new Int32Array(256))
  const n = b.generate(buf, 0, false)
  let nodes = 0
  for (let i = 0; i < n; i++) {
    if (b.make(buf[i])) nodes += depth === 1 ? 1 : boardPerft(b, depth - 1, buffers)
    b.unmake()
  }
  return nodes
}
