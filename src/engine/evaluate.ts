import type { Position } from '../core'
import {
  BISHOP,
  BLACK,
  Board,
  KING,
  KING_TABLE,
  KNIGHT,
  KNIGHT_TABLE,
  PAWN,
  QUEEN,
  RAYS,
  RAY_LEN,
  ROOK,
  WHITE,
  makePiece,
} from './board'
import { FULL_PHASE } from './pst'

/**
 * Static evaluation, in centipawns.
 *
 * The base is tapered material and piece-square values (see pst.ts), which the
 * board keeps up to date move by move. On top of that, computed here:
 *  - pawn structure: passed pawns (more as they advance, and with the kings'
 *    distance to the path in the endgame), doubled and isolated pawns;
 *  - mobility: squares each piece reaches that aren't covered by enemy pawns;
 *  - king safety: enemy pieces bearing on the squares around the king, and the
 *    pawn shield in front of it;
 *  - the bishop pair, rooks on open and half-open files;
 *  - endgame knowledge: drawish material is scaled toward zero, and a lone
 *    king is driven to the edge so basic mates get finished.
 */

const PASSED_MG = [0, 0, 5, 10, 20, 35, 60, 0]
const PASSED_EG = [0, 10, 15, 25, 45, 75, 120, 0]
const DOUBLED = [-10, -20]
const ISOLATED = [-8, -14]
const BISHOP_PAIR = [30, 55]
const ROOK_OPEN = [30, 12]
const ROOK_HALF_OPEN = [14, 6]
const SHIELD = 10
const TEMPO = 12

// Mobility weights per reachable square, centered on a typical count.
const MOB_CENTER = new Int32Array([0, 0, 4, 7, 7, 14, 0, 0])
const MOB_MG = new Int32Array([0, 0, 4, 5, 2, 1, 0, 0])
const MOB_EG = new Int32Array([0, 0, 4, 5, 4, 2, 0, 0])

// King-safety units per attacker type, and the penalty curve by total units.
const ATTACK_UNITS = new Int32Array([0, 0, 2, 2, 3, 5, 0, 0])
const SAFETY = new Int32Array(100)
for (let i = 0; i < 100; i++) SAFETY[i] = Math.min(500, Math.round(i * i * 0.85))

// Scratch, reused by every call so evaluating allocates nothing. Index [color * 8 + file] or [color * 64 + square].
const pawnFiles = new Int8Array(16)
/** Per file, the row of each side's least advanced pawn (8 / -1 when there is none), for passed pawns. */
const backRow = new Int8Array(16)
const pawnAttacks = new Uint8Array(128)
const kingZone = new Uint8Array(128)

// Recently computed evaluations, by position hash. Searches meet the same positions again and again.
const CACHE_BITS = 16
const cacheLo = new Int32Array(1 << CACHE_BITS)
const cacheHi = new Int32Array(1 << CACHE_BITS)
const cacheScore = new Int32Array(1 << CACHE_BITS)
const cacheSet = new Uint8Array(1 << CACHE_BITS)

const distance = (a: number, b: number) => Math.max(Math.abs((a >> 3) - (b >> 3)), Math.abs((a & 7) - (b & 7)))
const centerDistance = (s: number) => Math.max(3 - (s >> 3), (s >> 3) - 4) + Math.max(3 - (s & 7), (s & 7) - 4)

/** Evaluation from the side to move's point of view, including a small bonus for having the move. */
export function evaluateBoard(b: Board): number {
  const slot = b.hashLo & ((1 << CACHE_BITS) - 1)
  let white: number
  if (cacheSet[slot] && cacheLo[slot] === b.hashLo && cacheHi[slot] === b.hashHi) {
    white = cacheScore[slot]
  } else {
    white = evaluateWhite(b)
    cacheLo[slot] = b.hashLo
    cacheHi[slot] = b.hashHi
    cacheScore[slot] = white
    cacheSet[slot] = 1
  }
  return (b.side === WHITE ? white : -white) + TEMPO
}

/**
 * Just material and placement, blended by phase, from the side to move's view.
 * Cheap; the quiescence search uses it to skip the full evaluation when the
 * position is hopelessly outside the window either way.
 */
export function quickEvaluate(b: Board): number {
  const phase = Math.min(FULL_PHASE, b.phase)
  const white = ((b.mg[WHITE] - b.mg[BLACK]) * phase + (b.eg[WHITE] - b.eg[BLACK]) * (FULL_PHASE - phase)) / FULL_PHASE
  return (b.side === WHITE ? white : -white) | 0
}

/** Static evaluation of a core position, positive when white is better. For tests and tools. */
export function evaluate(pos: Position): number {
  return evaluateWhite(Board.fromPosition(pos))
}

function evaluateWhite(b: Board): number {
  const board = b.sq
  const count = b.count

  // Bare material questions first: some endings can't be won at all.
  const wPawns = count[makePiece(PAWN, WHITE)]
  const bPawns = count[makePiece(PAWN, BLACK)]
  const wMinor = count[makePiece(KNIGHT, WHITE)] + count[makePiece(BISHOP, WHITE)]
  const bMinor = count[makePiece(KNIGHT, BLACK)] + count[makePiece(BISHOP, BLACK)]
  const wMajor = count[makePiece(ROOK, WHITE)] + count[makePiece(QUEEN, WHITE)]
  const bMajor = count[makePiece(ROOK, BLACK)] + count[makePiece(QUEEN, BLACK)]
  if (wPawns + bPawns + wMajor + bMajor === 0 && wMinor <= 1 && bMinor <= 1) return 0

  let mg = b.mg[WHITE] - b.mg[BLACK]
  let eg = b.eg[WHITE] - b.eg[BLACK]

  // ---- pawn maps -------------------------------------------------------------
  pawnFiles.fill(0)
  backRow.fill(-1, 0, 8)
  backRow.fill(8, 8, 16)
  pawnAttacks.fill(0)
  kingZone.fill(0)
  for (let s = 0; s < 64; s++) {
    const p = board[s]
    if ((p & 7) !== PAWN) continue
    const c = p >> 3
    const file = s & 7
    const row = s >> 3
    pawnFiles[c * 8 + file]++
    if (c === WHITE) {
      // White advances toward row 0, so its least advanced pawn has the largest row.
      if (row > backRow[file]) backRow[file] = row
      if (row > 0) {
        if (file > 0) pawnAttacks[s - 9] = 1
        if (file < 7) pawnAttacks[s - 7] = 1
      }
    } else {
      if (row < backRow[8 + file]) backRow[8 + file] = row
      if (row < 7) {
        if (file > 0) pawnAttacks[64 + s + 7] = 1
        if (file < 7) pawnAttacks[64 + s + 9] = 1
      }
    }
  }

  // King zones: the king's square, its neighbors, and the row beyond in front.
  for (let c = 0; c < 2; c++) {
    const k = b.king[c]
    const o = c * 64
    kingZone[o + k] = 1
    for (let i = k * 8, end = i + KING_TABLE.count[k]; i < end; i++) {
      const t = KING_TABLE.list[i]
      kingZone[o + t] = 1
      const ahead = t + (c === WHITE ? -8 : 8)
      if (ahead >= 0 && ahead < 64 && Math.abs((ahead & 7) - (k & 7)) <= 1) kingZone[o + ahead] = 1
    }
  }

  let wUnits = 0
  let bUnits = 0
  let wAttackers = 0
  let bAttackers = 0
  let wBishops = 0
  let bBishops = 0

  for (let s = 0; s < 64; s++) {
    const p = board[s]
    if (!p) continue
    const type = p & 7
    const c = p >> 3
    const sign = c === WHITE ? 1 : -1
    const them = c ^ 1
    const themSq = them * 64
    const file = s & 7
    const row = s >> 3

    switch (type) {
      case PAWN: {
        const rank = c === WHITE ? 7 - row : row // 1..6 ranks travelled
        // Passed: no enemy pawn ahead on this file or the neighboring ones.
        let passed = true
        for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1) && passed; f++) {
          if (c === WHITE ? backRow[8 + f] < row : backRow[f] > row) passed = false
        }
        if (passed) {
          mg += sign * PASSED_MG[rank]
          let bonus = PASSED_EG[rank]
          // In the endgame the kings decide: our king near the path helps, theirs stops it.
          const stop = s + (c === WHITE ? -8 : 8)
          if (rank >= 3) {
            bonus += (distance(b.king[them], stop) * 5 - distance(b.king[c], stop) * 2) * (rank - 2)
            if (board[stop]) bonus -= PASSED_EG[rank] >> 2
          }
          eg += sign * bonus
        }
        const own = pawnFiles[c * 8 + file]
        if (own > 1) {
          mg += sign * ((DOUBLED[0] / own) | 0)
          eg += sign * ((DOUBLED[1] / own) | 0)
        }
        if ((file === 0 || !pawnFiles[c * 8 + file - 1]) && (file === 7 || !pawnFiles[c * 8 + file + 1])) {
          mg += sign * ISOLATED[0]
          eg += sign * ISOLATED[1]
        }
        break
      }
      case KNIGHT: {
        let mob = 0
        let zone = 0
        for (let i = s * 8, end = i + KNIGHT_TABLE.count[s]; i < end; i++) {
          const t = KNIGHT_TABLE.list[i]
          const occ = board[t]
          if ((!occ || occ >> 3 !== c) && !pawnAttacks[themSq + t]) mob++
          if (kingZone[themSq + t]) zone++
        }
        mg += sign * (mob - 4) * 4
        eg += sign * (mob - 4) * 4
        if (zone) {
          if (c === WHITE) { wAttackers++; wUnits += 2 * zone } else { bAttackers++; bUnits += 2 * zone }
        }
        break
      }
      case BISHOP:
      case ROOK:
      case QUEEN: {
        if (type === BISHOP) {
          if (c === WHITE) wBishops++
          else bBishops++
        }
        const d0 = type === BISHOP ? 4 : 0
        const d1 = type === ROOK ? 4 : 8
        let mob = 0
        let zone = 0
        for (let d = d0; d < d1; d++) {
          const base = (d * 64 + s) * 8
          for (let k = 0, n = RAY_LEN[d * 64 + s]; k < n; k++) {
            const t = RAYS[base + k]
            const occ = board[t]
            if (kingZone[themSq + t]) zone++
            if (occ) {
              if (occ >> 3 !== c && !pawnAttacks[themSq + t]) mob++
              break
            }
            if (!pawnAttacks[themSq + t]) mob++
          }
        }
        mg += sign * (mob - MOB_CENTER[type]) * MOB_MG[type]
        eg += sign * (mob - MOB_CENTER[type]) * MOB_EG[type]
        if (zone) {
          if (c === WHITE) { wAttackers++; wUnits += ATTACK_UNITS[type] * zone } else { bAttackers++; bUnits += ATTACK_UNITS[type] * zone }
        }
        if (type === ROOK && !pawnFiles[c * 8 + file]) {
          const open = !pawnFiles[them * 8 + file]
          mg += sign * (open ? ROOK_OPEN[0] : ROOK_HALF_OPEN[0])
          eg += sign * (open ? ROOK_OPEN[1] : ROOK_HALF_OPEN[1])
        }
        break
      }
      case KING: {
        // Pawn shield: own pawns on the king's file and its neighbors, one or two rows ahead.
        let shield = 0
        const forward = c === WHITE ? -8 : 8
        for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1); f++) {
          const one = row * 8 + f + forward
          const two = one + forward
          if (one >= 0 && one < 64 && board[one] === makePiece(PAWN, c)) shield += 2
          else if (two >= 0 && two < 64 && board[two] === makePiece(PAWN, c)) shield += 1
        }
        mg += sign * ((shield * SHIELD) >> 1)
        break
      }
    }
  }

  // King safety only matters with the queen on: one attacker is no attack.
  if (wAttackers >= 2 && count[makePiece(QUEEN, WHITE)]) mg += SAFETY[Math.min(99, wUnits)]
  if (bAttackers >= 2 && count[makePiece(QUEEN, BLACK)]) mg -= SAFETY[Math.min(99, bUnits)]

  if (wBishops >= 2) {
    mg += BISHOP_PAIR[0]
    eg += BISHOP_PAIR[1]
  }
  if (bBishops >= 2) {
    mg -= BISHOP_PAIR[0]
    eg -= BISHOP_PAIR[1]
  }

  // ---- endgames ----------------------------------------------------------------
  // A lone king: herd it to the edge and bring our king closer, so mates get finished.
  const wLone = wPawns + wMinor + wMajor === 0
  const bLone = bPawns + bMinor + bMajor === 0
  if (bLone && (wMajor > 0 || wMinor >= 2)) eg += 20 * centerDistance(b.king[BLACK]) + 6 * (14 - manhattan(b.king[WHITE], b.king[BLACK]))
  if (wLone && (bMajor > 0 || bMinor >= 2)) eg -= 20 * centerDistance(b.king[WHITE]) + 6 * (14 - manhattan(b.king[WHITE], b.king[BLACK]))

  const phase = Math.min(FULL_PHASE, b.phase)
  let score = (mg * phase + eg * (FULL_PHASE - phase)) / FULL_PHASE

  // Without pawns, being up a minor piece or less rarely wins.
  const strong = score > 0 ? WHITE : BLACK
  const strongPawns = strong === WHITE ? wPawns : bPawns
  if (strongPawns === 0) {
    const value = (c: number) =>
      3 * (count[makePiece(KNIGHT, c)] + count[makePiece(BISHOP, c)]) + 5 * count[makePiece(ROOK, c)] + 9 * count[makePiece(QUEEN, c)]
    const edge = value(strong) - value(strong ^ 1)
    if (edge <= 3) score /= edge <= 0 ? 8 : 4
  }

  // Truncate toward zero so a mirrored position scores exactly the negation.
  return Math.trunc(score)
}

function manhattan(a: number, b: number): number {
  return Math.abs((a >> 3) - (b >> 3)) + Math.abs((a & 7) - (b & 7))
}
