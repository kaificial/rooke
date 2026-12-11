import { moveFromUci } from '../core'
import type { Move, Position } from '../core'
import { Board, QUEEN, SEE_VALUE, moveToUci } from './board'
import { evaluateBoard, quickEvaluate } from './evaluate'
import { MATE, MATE_THRESHOLD } from './score'
import { BOUND_EXACT, BOUND_LOWER, BOUND_UPPER, TranspositionTable } from './transposition'

const INFINITY = 1_000_000
const MAX_PLY = 96
const MAX_MOVES = 256

// Move ordering scores. Higher is searched first.
const ORDER_TT = 1 << 30
const ORDER_GOOD_CAPTURE = 1 << 28
const ORDER_KILLER_1 = 1 << 27
const ORDER_KILLER_2 = (1 << 27) - 1
const ORDER_COUNTER = (1 << 27) - 2
const ORDER_BAD_CAPTURE = -(1 << 28)

const HISTORY_MAX = 16384

/** Late-move reduction by depth and move number: ln(d) * ln(m) / 2.25 + 0.75, as in many engines. */
const LMR = new Int8Array(64 * 64)
for (let d = 1; d < 64; d++) {
  for (let m = 1; m < 64; m++) LMR[d * 64 + m] = Math.floor(0.75 + (Math.log(d) * Math.log(m)) / 2.25)
}

export interface Progress {
  /** The best move found so far at this depth. */
  move: Move
  /** Centipawns from white's point of view. */
  score: number
  pv: Move[]
  depth: number
  nodes: number
  elapsedMs: number
}

export interface SearchOptions {
  /** Never search deeper than this many plies. */
  maxDepth: number
  /** Stop thinking after about this long. `Infinity` for a pure depth-limited search. */
  timeMs: number
  /**
   * Hashes of every earlier position in the game (not including the current
   * one), as flat [lo, hi, lo, hi, ...] pairs, so the engine can see repetitions.
   */
  history?: readonly number[]
  /** Called whenever the engine finds a new best move at some depth. */
  onProgress?: (progress: Progress) => void
  table?: TranspositionTable
  now?: () => number
}

export interface SearchResult {
  move: Move | null
  /** Centipawns from white's point of view. Forced mates are beyond MATE_THRESHOLD. */
  score: number
  pv: Move[]
  /** The deepest iteration that produced the chosen move. */
  depth: number
  nodes: number
  elapsedMs: number
}

/**
 * Iterative-deepening alpha-beta search.
 *
 * It searches one ply deep, then two, then three and so on until it runs out
 * of time or depth. Each pass is cheap compared to the next, and the best move
 * and the transposition table from one pass make the next far more efficient,
 * so a time limit can be honored without ever being left with no answer.
 *
 * On top of plain alpha-beta (principal variation search) it uses:
 *  - a transposition table (a position reached by two move orders is searched once),
 *  - aspiration windows at the root,
 *  - null-move pruning, reverse futility pruning and razoring,
 *  - futility pruning, late move pruning and SEE pruning of moves that lose material,
 *  - late move reductions (later quiet moves are searched shallower first),
 *  - internal iterative reduction when there is no table move to start with,
 *  - move ordering by table move, SEE-sorted captures, killers, countermoves and history,
 *  - check extensions, a quiescence search and repetition detection.
 *
 * The search runs on the engine's own fast board (board.ts); the core
 * `Position` passed in is only read, never changed.
 */
export function search(pos: Position, options: SearchOptions): SearchResult {
  return new Searcher(pos, options).run()
}

class Searcher {
  private readonly root: Position
  private readonly board: Board
  private readonly options: SearchOptions
  private readonly table: TranspositionTable
  private readonly now: () => number
  private readonly startedAt: number
  private readonly deadline: number

  private nodes = 0
  private stopped = false

  private readonly moves = new Int32Array(MAX_PLY * MAX_MOVES)
  private readonly scores = new Int32Array(MAX_PLY * MAX_MOVES)
  private readonly quietsTried = new Int32Array(MAX_PLY * 64)
  private readonly killers = new Int32Array(MAX_PLY * 2)
  private readonly history = new Int32Array(2 * 64 * 64)
  private readonly counters = new Int32Array(64 * 64)
  /** The move played at each ply of the current line (0 for a null move). */
  private readonly played = new Int32Array(MAX_PLY + 1)
  private readonly evals = new Int32Array(MAX_PLY + 1)
  private readonly pv = new Int32Array(MAX_PLY * MAX_PLY)
  private readonly pvLength = new Int32Array(MAX_PLY + 1)

  private rootMoves: number[] = []
  private best: { move: number; score: number; pv: number[]; depth: number } | null = null

  constructor(pos: Position, options: SearchOptions) {
    this.root = pos
    this.board = Board.fromPosition(pos)
    this.board.setHistory(options.history ?? [])
    this.options = options
    this.table = options.table ?? new TranspositionTable(18)
    this.table.newSearch()
    this.now = options.now ?? (() => Date.now())
    this.startedAt = this.now()
    this.deadline = this.startedAt + options.timeMs
  }

  run(): SearchResult {
    const b = this.board
    const sign = b.side === 0 ? 1 : -1

    this.rootMoves = this.legalMoves()
    if (this.rootMoves.length === 0) {
      const score = b.inCheck() ? -MATE : 0
      return { move: null, score: sign * score || 0, pv: [], depth: 0, nodes: 0, elapsedMs: this.elapsed() }
    }

    // A forced move needs no thought. Still report it so the screen has something to show.
    if (this.rootMoves.length === 1) {
      const only = this.rootMoves[0]
      b.make(only)
      const score = -this.quiescence(-INFINITY, INFINITY, 1)
      b.unmake()
      this.report(only, score, [only], 1)
      return this.result(only, score, [only], 1)
    }

    let previous = 0
    const limit = Math.min(this.options.maxDepth, MAX_PLY - 8)
    for (let depth = 1; depth <= limit; depth++) {
      const score = this.aspiration(depth, previous)
      if (this.stopped) break
      previous = score

      // A forced mate that fits in this depth won't get any shorter by looking deeper.
      if (Math.abs(score) >= MATE_THRESHOLD && MATE - Math.abs(score) <= depth) break
      // The think time is a fixed budget per move. An unfinished pass still counts (the root
      // search keeps any move that proved better), so keep going unless there is clearly
      // too little time left for the next pass to get through even its first move.
      if (this.elapsed() > this.options.timeMs * 0.7) break
    }

    const best = this.best ?? { move: this.rootMoves[0], score: 0, pv: [this.rootMoves[0]], depth: 0 }
    return this.result(best.move, best.score, best.pv, best.depth)
  }

  private result(move: number, score: number, pv: number[], depth: number): SearchResult {
    const sign = this.board.side === 0 ? 1 : -1
    const line = this.toCoreLine(pv)
    return {
      move: line[0] ?? this.toCoreLine([move])[0],
      score: sign * score,
      pv: line,
      depth,
      nodes: this.nodes,
      elapsedMs: this.elapsed(),
    }
  }

  /** Turns engine moves into core moves by replaying them on a copy of the root position. */
  private toCoreLine(line: number[]): Move[] {
    const pos = this.root.clone()
    const out: Move[] = []
    for (const m of line) {
      const move = moveFromUci(pos, moveToUci(m))
      if (!move) break
      out.push(move)
      pos.makeMove(move)
    }
    return out
  }

  private elapsed(): number {
    return this.now() - this.startedAt
  }

  private legalMoves(): number[] {
    const b = this.board
    const n = b.generate(this.moves, 0, false)
    const legal: number[] = []
    for (let i = 0; i < n; i++) {
      if (b.make(this.moves[i])) legal.push(this.moves[i])
      b.unmake()
    }
    return legal
  }

  /** Searches with a narrow window around the last score and widens it if the result falls outside. */
  private aspiration(depth: number, previous: number): number {
    if (depth < 5 || Math.abs(previous) >= MATE_THRESHOLD) return this.searchRoot(depth, -INFINITY, INFINITY)

    let window = 20
    let alpha = previous - window
    let beta = previous + window
    for (;;) {
      const score = this.searchRoot(depth, alpha, beta)
      if (this.stopped) return score
      if (score <= alpha) {
        beta = (alpha + beta) >> 1
        alpha = Math.max(-INFINITY, score - window)
      } else if (score >= beta) {
        beta = Math.min(INFINITY, score + window)
      } else {
        return score
      }
      window += window >> 1
      if (window > 1000) {
        alpha = -INFINITY
        beta = INFINITY
      }
    }
  }

  private searchRoot(depth: number, alphaStart: number, beta: number): number {
    const b = this.board
    let alpha = alphaStart
    let bestScore = -INFINITY
    let bestIndex = 0
    const scores = new Array<number>(this.rootMoves.length).fill(-INFINITY)
    this.pvLength[0] = 0

    for (let i = 0; i < this.rootMoves.length; i++) {
      const move = this.rootMoves[i]
      b.make(move)
      this.played[0] = move
      const givesCheck = b.inCheck()

      let score: number
      if (i === 0) {
        score = -this.negamax(depth - 1, -beta, -alpha, 1, false)
      } else {
        // Later root moves: a reduced null-window look first, if they are quiet and late.
        let reduction = 0
        const quiet = !this.isNoisy(move) && !givesCheck
        if (depth >= 3 && i >= 3 && quiet) reduction = Math.max(0, LMR[Math.min(depth, 63) * 64 + Math.min(i, 63)] - 1)
        score = -this.negamax(depth - 1 - reduction, -alpha - 1, -alpha, 1, true)
        if (score > alpha && reduction > 0 && !this.stopped) score = -this.negamax(depth - 1, -alpha - 1, -alpha, 1, true)
        if (score > alpha && score < beta && !this.stopped) score = -this.negamax(depth - 1, -beta, -alpha, 1, false)
      }
      b.unmake()
      if (this.stopped) break

      scores[i] = score
      if (score > bestScore) {
        bestScore = score
        bestIndex = i
        if (score > alpha) {
          alpha = score
          const pv = [move]
          for (let k = 0; k < this.pvLength[1]; k++) pv.push(this.pv[1 * MAX_PLY + k])
          this.best = { move, score, pv, depth }
          if (score < beta) this.report(move, score, pv, depth)
        }
        if (alpha >= beta) break
      }
    }

    // Try the best move first next time, then the rest by how they scored.
    const order = this.rootMoves.map((move, i) => ({ move, score: i === bestIndex ? INFINITY : scores[i] }))
    order.sort((a, c) => c.score - a.score)
    this.rootMoves = order.map((entry) => entry.move)
    return bestScore
  }

  private report(_move: number, score: number, pv: number[], depth: number): void {
    if (!this.options.onProgress) return
    const sign = this.board.side === 0 ? 1 : -1
    const line = this.toCoreLine(pv)
    if (line.length === 0) return
    this.options.onProgress({ move: line[0], score: sign * score, pv: line, depth, nodes: this.nodes, elapsedMs: this.elapsed() })
  }

  private isNoisy(m: number): boolean {
    return ((m >> 12) & 7) !== 0 || this.board.capturedBy(m) !== 0
  }

  private checkTime(): void {
    if (this.now() >= this.deadline) this.stopped = true
  }

  private negamax(depthIn: number, alphaIn: number, betaIn: number, ply: number, cutNode: boolean): number {
    const b = this.board
    const table = this.table
    let depth = depthIn
    let alpha = alphaIn
    let beta = betaIn
    this.pvLength[ply] = 0

    if ((++this.nodes & 2047) === 0) this.checkTime()
    if (this.stopped) return 0

    if (b.halfmove >= 100 || b.isRepetition()) return 0
    if (ply >= MAX_PLY - 2) return evaluateBoard(b)

    // If a mate is already known, a slower mate or a later loss is no use here.
    alpha = Math.max(alpha, -MATE + ply)
    beta = Math.min(beta, MATE - ply - 1)
    if (alpha >= beta) return alpha

    const inCheck = b.inCheck()
    if (inCheck) depth++ // never stop in the middle of a check
    if (depth <= 0) return this.quiescence(alpha, beta, ply)

    const pvNode = beta - alpha > 1
    const us = b.side

    let ttMove = 0
    let ttScore = 0
    let ttBound = 0
    let ttDepth = -1
    const hit = table.probe(b.hashLo, b.hashHi)
    if (hit >= 0) {
      ttMove = table.move[hit]
      ttScore = fromTable(table.score[hit], ply)
      ttBound = table.bound[hit]
      ttDepth = table.depth[hit]
      if (!pvNode && ttDepth >= depth) {
        if (ttBound === BOUND_EXACT) return ttScore
        if (ttBound === BOUND_LOWER && ttScore >= beta) return ttScore
        if (ttBound === BOUND_UPPER && ttScore <= alpha) return ttScore
      }
    }

    let staticEval = -INFINITY
    let improving = false
    if (!inCheck) {
      staticEval = evaluateBoard(b)
      // The table's score is a better guess than the static evaluation when its bound allows it.
      let estimate = staticEval
      if (hit >= 0 && (ttBound === BOUND_EXACT || (ttBound === BOUND_LOWER ? ttScore > staticEval : ttScore < staticEval))) {
        estimate = ttScore
      }
      this.evals[ply] = staticEval
      improving = ply >= 2 && this.evals[ply - 2] !== -INFINITY && staticEval > this.evals[ply - 2]

      if (!pvNode && Math.abs(beta) < MATE_THRESHOLD) {
        // Reverse futility: far enough ahead already that a shallow search won't change anything.
        if (depth <= 7 && estimate - (75 * depth - (improving ? 60 : 0)) >= beta) return estimate

        // Razoring: hopelessly behind at low depth, so only captures could save it.
        if (depth <= 2 && estimate + 250 * depth < alpha) {
          const score = this.quiescence(alpha - 1, alpha, ply)
          if (score < alpha) return score
        }

        // Null move: if passing still leaves us above beta, a real move surely would too.
        if (depth >= 3 && estimate >= beta && this.played[ply - 1] !== 0 && b.hasNonPawnMaterial(us)) {
          const reduction = 3 + Math.floor(depth / 4) + Math.min(3, Math.floor((estimate - beta) / 200))
          b.makeNull()
          this.played[ply] = 0
          const score = -this.negamax(depth - 1 - reduction, -beta, -beta + 1, ply + 1, !cutNode)
          b.unmakeNull()
          if (this.stopped) return 0
          if (score >= beta) return score >= MATE_THRESHOLD ? beta : score
        }
      }
    } else {
      this.evals[ply] = -INFINITY
    }

    // Internal iterative reduction: with no table move to start from, a full-depth search here is a guess anyway.
    if (depth >= 4 && ttMove === 0 && (pvNode || cutNode)) depth--

    const base = ply * MAX_MOVES
    const end = b.generate(this.moves, base, false)
    this.scoreMoves(base, end, ttMove, ply, false)

    const previous = this.played[ply - 1]
    let best = -INFINITY
    let bestMove = 0
    let legal = 0
    let quiets = 0
    const futilityMargin = staticEval + 90 + 90 * depth
    const lmpLimit = improving ? 3 + depth * depth : (3 + depth * depth) >> 1

    for (let i = base; i < end; i++) {
      const move = this.pick(i, end)
      const captured = b.capturedBy(move)
      const promo = (move >> 12) & 7
      const quiet = !captured && !promo
      const orderScore = this.scores[i]

      // Pruning of hopeless moves, once there is at least one move that doesn't lose to mate.
      if (ply > 0 && best > -MATE_THRESHOLD && !inCheck) {
        if (quiet) {
          if (!pvNode && depth <= 8 && quiets >= lmpLimit) continue
          if (depth <= 8 && futilityMargin <= alpha && orderScore < ORDER_COUNTER) continue
          if (depth <= 8 && orderScore < ORDER_COUNTER && b.see(move) < -25 * depth * depth) continue
        } else if (depth <= 6 && orderScore < ORDER_GOOD_CAPTURE && b.see(move) < -95 * depth) {
          continue
        }
      }

      if (!b.make(move)) {
        b.unmake()
        continue
      }
      legal++
      this.played[ply] = move
      const givesCheck = b.inCheck()

      let score: number
      if (legal === 1) {
        score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, !pvNode && !cutNode)
      } else {
        let reduction = 0
        if (depth >= 3 && legal > 1 + (pvNode ? 1 : 0) && (quiet || orderScore < 0)) {
          reduction = LMR[Math.min(depth, 63) * 64 + Math.min(legal, 63)]
          if (pvNode) reduction--
          if (cutNode) reduction++
          if (!improving) reduction++
          if (givesCheck) reduction--
          if (orderScore >= ORDER_COUNTER) reduction-- // killers and the countermove
          if (quiet) reduction -= Math.trunc(this.history[(us * 64 + (move & 63)) * 64 + ((move >> 6) & 63)] / 6000)
          reduction = Math.max(0, Math.min(reduction, depth - 2))
        }
        score = -this.negamax(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true)
        if (score > alpha && reduction > 0) score = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1, !cutNode)
        if (score > alpha && score < beta) score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, false)
      }
      b.unmake()
      if (this.stopped) return 0

      if (score > best) {
        best = score
        if (score > alpha) {
          bestMove = move
          alpha = score
          const row = ply * MAX_PLY
          const child = (ply + 1) * MAX_PLY
          this.pv[row] = move
          const n = this.pvLength[ply + 1]
          for (let k = 0; k < n; k++) this.pv[row + 1 + k] = this.pv[child + k]
          this.pvLength[ply] = n + 1

          if (alpha >= beta) {
            if (quiet) this.rewardQuiet(move, previous, depth, ply, us, quiets)
            break
          }
        }
      }
      if (quiet && quiets < 64) this.quietsTried[ply * 64 + quiets++] = move
    }

    if (legal === 0) return inCheck ? -MATE + ply : 0

    const bound = best >= beta ? BOUND_LOWER : bestMove !== 0 ? BOUND_EXACT : BOUND_UPPER
    table.store(b.hashLo, b.hashHi, depth, toTable(best, ply), bound, bestMove || ttMove)
    return best
  }

  /** Searches only captures and promotions (all moves when in check), so a trade that is half over isn't scored as if it were done. */
  private quiescence(alphaIn: number, beta: number, ply: number): number {
    const b = this.board
    let alpha = alphaIn

    if ((++this.nodes & 2047) === 0) this.checkTime()
    if (this.stopped) return 0
    if (ply >= MAX_PLY - 2) return evaluateBoard(b)
    if (b.halfmove >= 100) return 0

    const hit = this.table.probe(b.hashLo, b.hashHi)
    let ttMove = 0
    if (hit >= 0) {
      ttMove = this.table.move[hit]
      const score = fromTable(this.table.score[hit], ply)
      const bound = this.table.bound[hit]
      if (bound === BOUND_EXACT || (bound === BOUND_LOWER && score >= beta) || (bound === BOUND_UPPER && score <= alpha)) return score
    }

    const inCheck = b.inCheck()
    let best = -INFINITY
    let stand = -INFINITY
    if (!inCheck) {
      // Lazy evaluation: when material alone is far beyond beta, the rest won't bring it back.
      const quick = quickEvaluate(b)
      stand = quick - 400 >= beta ? quick : evaluateBoard(b)
      if (stand >= beta) return stand
      if (stand > alpha) alpha = stand
      best = stand
    }

    const base = ply * MAX_MOVES
    const end = b.generate(this.moves, base, !inCheck)
    this.scoreMoves(base, end, ttMove, ply, !inCheck)
    let legal = 0
    let bestMove = 0

    for (let i = base; i < end; i++) {
      const move = this.pick(i, end)
      if (!inCheck) {
        const captured = b.capturedBy(move)
        const promo = (move >> 12) & 7
        // Delta pruning: even winning this piece outright can't lift us back to alpha.
        if (!promo && stand + SEE_VALUE[captured & 7] + 200 <= alpha) continue
        // Captures that lose material are not worth a look here.
        if (this.scores[i] < ORDER_GOOD_CAPTURE && b.see(move) < 0) continue
      }

      if (!b.make(move)) {
        b.unmake()
        continue
      }
      legal++
      const score = -this.quiescence(-beta, -alpha, ply + 1)
      b.unmake()
      if (this.stopped) return 0

      if (score > best) {
        best = score
        if (score > alpha) {
          alpha = score
          bestMove = move
          if (alpha >= beta) break
        }
      }
    }

    if (inCheck && legal === 0) return -MATE + ply

    const bound = best >= beta ? BOUND_LOWER : bestMove !== 0 ? BOUND_EXACT : BOUND_UPPER
    this.table.store(b.hashLo, b.hashHi, 0, toTable(best, ply), bound, bestMove)
    return best
  }

  /**
   * Orders moves: the table move, then captures that don't lose material (most
   * valuable victim first), then killers and the countermove, then quiet moves
   * by history, then losing captures.
   */
  private scoreMoves(start: number, end: number, ttMove: number, ply: number, noisyOnly: boolean): void {
    const b = this.board
    const us = b.side
    const killer1 = this.killers[ply * 2]
    const killer2 = this.killers[ply * 2 + 1]
    const previous = ply > 0 ? this.played[ply - 1] : 0
    const counter = previous ? this.counters[(previous & 63) * 64 + ((previous >> 6) & 63)] : 0

    for (let i = start; i < end; i++) {
      const m = this.moves[i]
      if (m === ttMove) {
        this.scores[i] = ORDER_TT
        continue
      }
      const captured = b.capturedBy(m) & 7
      const promo = (m >> 12) & 7
      if (captured || promo) {
        const attacker = b.sq[m & 63] & 7
        const mvvLva = SEE_VALUE[captured] * 8 - SEE_VALUE[attacker] / 100 + (promo === QUEEN ? 9000 : 0)
        // Underpromotions are almost never right; put them last.
        if (promo && promo !== QUEEN) {
          this.scores[i] = ORDER_BAD_CAPTURE - 1000 + promo
          continue
        }
        const safe = SEE_VALUE[captured] >= SEE_VALUE[attacker] || b.see(m) >= 0
        this.scores[i] = (safe ? ORDER_GOOD_CAPTURE : ORDER_BAD_CAPTURE) + mvvLva
        continue
      }
      if (noisyOnly) {
        this.scores[i] = 0
        continue
      }
      if (m === killer1) this.scores[i] = ORDER_KILLER_1
      else if (m === killer2) this.scores[i] = ORDER_KILLER_2
      else if (m === counter) this.scores[i] = ORDER_COUNTER
      else this.scores[i] = this.history[(us * 64 + (m & 63)) * 64 + ((m >> 6) & 63)]
    }
  }

  /** Selection-sort step: swaps the best remaining move into position `from` and returns it. */
  private pick(from: number, end: number): number {
    const scores = this.scores
    const moves = this.moves
    let best = from
    for (let i = from + 1; i < end; i++) if (scores[i] > scores[best]) best = i
    if (best !== from) {
      const m = moves[from]
      moves[from] = moves[best]
      moves[best] = m
      const s = scores[from]
      scores[from] = scores[best]
      scores[best] = s
    }
    return moves[from]
  }

  /**
   * A quiet move that caused a cutoff is probably good in sibling positions too:
   * remember it as a killer and countermove, raise its history and lower the
   * history of the quiet moves tried before it.
   */
  private rewardQuiet(move: number, previous: number, depth: number, ply: number, us: number, tried: number): void {
    if (this.killers[ply * 2] !== move) {
      this.killers[ply * 2 + 1] = this.killers[ply * 2]
      this.killers[ply * 2] = move
    }
    if (previous) this.counters[(previous & 63) * 64 + ((previous >> 6) & 63)] = move

    const bonus = Math.min(1600, 32 * depth * depth)
    this.updateHistory(move, us, bonus)
    for (let k = 0; k < tried; k++) this.updateHistory(this.quietsTried[ply * 64 + k], us, -bonus)
  }

  private updateHistory(move: number, us: number, bonus: number): void {
    const index = (us * 64 + (move & 63)) * 64 + ((move >> 6) & 63)
    const h = this.history[index]
    // Gravity: the closer a score is to the cap, the less a bonus moves it.
    this.history[index] = h + bonus - Math.trunc((h * Math.abs(bonus)) / HISTORY_MAX)
  }
}

// Mate scores are relative to the node that found them ("mate in 3 from here"), but a table
// entry may be reused at a different depth in the tree, so it is stored relative to the root.
function toTable(score: number, ply: number): number {
  if (score >= MATE_THRESHOLD) return score + ply
  if (score <= -MATE_THRESHOLD) return score - ply
  return score
}

function fromTable(score: number, ply: number): number {
  if (score >= MATE_THRESHOLD) return score - ply
  if (score <= -MATE_THRESHOLD) return score + ply
  return score
}
