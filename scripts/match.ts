/**
 * Headless match: Rooke against Stockfish, to measure the engine.
 *
 *   npm run match -- --games 20 --elo 1500 --ms 200
 *   npm run match -- --games 40 --vs legacy      (A/B against the previous engine)
 *
 * Options:
 *   --vs NAME     opponent: "stockfish" (default) or "legacy", the engine as it
 *                 was before the rewrite (scripts/legacy), for A/B testing.
 *   --games N     games to play (in pairs, each opening once with each color). Default 10.
 *   --ms N        think time per move for both engines, in ms. Default 200.
 *   --elo N       Stockfish UCI_Elo (1320..3190). Omit for --skill instead.
 *   --skill N     Stockfish Skill Level (0..20). Default 20 when --elo is not given.
 *   --offset N    first opening to use, so several processes can split the book.
 *   --verbose     print every game's moves.
 *
 * Rooke runs in this process; Stockfish (the lite single-threaded WASM build
 * from the `stockfish` package) runs as a child process speaking UCI.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { Game, moveFromUci, moveToUci } from '../src/core'
import { search } from '../src/engine/search'
import { TranspositionTable } from '../src/engine/transposition'
import { OPENINGS } from './openings'
import { search as legacySearch } from './legacy/search'
import { TranspositionTable as LegacyTable } from './legacy/transposition'

const args = process.argv.slice(2)
const option = (name: string, fallback?: number): number | undefined => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const GAMES = option('games', 10)!
const MS = option('ms', 200)!
const ELO = option('elo')
const SKILL = option('skill', 20)!
const OFFSET = option('offset', 0)!
const VERBOSE = args.includes('--verbose')
const VS = args.includes('--vs') ? args[args.indexOf('--vs') + 1] : 'stockfish'

class Stockfish {
  private readonly child
  private readonly waiters: { test: (line: string) => boolean; resolve: (line: string) => void }[] = []

  constructor() {
    const require = createRequire(import.meta.url)
    const findEngine = require('stockfish/scripts/findEngine.js') as (flavor: string) => string
    this.child = spawn(process.execPath, [findEngine('lite-single')], { stdio: ['pipe', 'pipe', 'inherit'] })
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      const i = this.waiters.findIndex((w) => w.test(line))
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(line)
    })
  }

  send(command: string): void {
    this.child.stdin.write(command + '\n')
  }

  waitFor(test: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => this.waiters.push({ test, resolve }))
  }

  async init(): Promise<void> {
    this.send('uci')
    await this.waitFor((l) => l === 'uciok')
    if (ELO !== undefined) {
      this.send('setoption name UCI_LimitStrength value true')
      this.send(`setoption name UCI_Elo value ${ELO}`)
    } else {
      this.send(`setoption name Skill Level value ${SKILL}`)
    }
    this.send('isready')
    await this.waitFor((l) => l === 'readyok')
  }

  async bestMove(fen: string, moves: string[]): Promise<string> {
    this.send(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`)
    this.send(`go movetime ${MS}`)
    const line = await this.waitFor((l) => l.startsWith('bestmove'))
    return line.split(' ')[1]
  }

  newGame(): void {
    this.send('ucinewgame')
  }

  quit(): void {
    this.send('quit')
    this.child.kill()
  }
}

type Result = 1 | 0.5 | 0

interface Opponent {
  newGame(): void
  bestMove(game: Game, openingFen: string, moves: string[]): Promise<string>
}

function stockfishOpponent(sf: Stockfish): Opponent {
  return { newGame: () => sf.newGame(), bestMove: (_game, fen, moves) => sf.bestMove(fen, moves) }
}

function legacyOpponent(): Opponent {
  let table = new LegacyTable(20)
  return {
    newGame: () => (table = new LegacyTable(20)),
    bestMove: async (game) =>
      moveToUci(legacySearch(game.position, { maxDepth: 64, timeMs: MS, history: game.previousPositionHashes(), table }).move!),
  }
}

async function playGame(sf: Opponent, openingFen: string, rookeColor: 'w' | 'b'): Promise<{ score: Result; reason: string; moves: string[] }> {
  const game = new Game(openingFen)
  const table = new TranspositionTable(20)
  const uciMoves: string[] = []
  sf.newGame()

  while (!game.outcome) {
    let uci: string
    if (game.turn === rookeColor) {
      const result = search(game.position, {
        maxDepth: 64,
        timeMs: MS,
        history: game.previousPositionHashes(),
        table,
      })
      uci = moveToUci(result.move!)
    } else {
      uci = await sf.bestMove(game, openingFen, uciMoves)
    }
    const move = moveFromUci(game.position, uci)
    if (!move) throw new Error(`Illegal move ${uci} in ${game.position.toFen()}`)
    game.play(move)
    uciMoves.push(uci)
    if (game.history.length > 600) break // safety net
  }

  const outcome = game.outcome
  if (!outcome) return { score: 0.5, reason: 'move limit', moves: uciMoves }
  if (outcome.kind === 'draw') return { score: 0.5, reason: outcome.reason, moves: uciMoves }
  return { score: outcome.winner === rookeColor ? 1 : 0, reason: outcome.kind, moves: uciMoves }
}

function eloDiff(score: number, games: number): string {
  const p = score / games
  if (p <= 0) return '-inf'
  if (p >= 1) return '+inf'
  return (-400 * Math.log10(1 / p - 1)).toFixed(0)
}

async function main(): Promise<void> {
  let stockfish: Stockfish | null = null
  let sf: Opponent
  let label: string
  if (VS === 'legacy') {
    sf = legacyOpponent()
    label = 'legacy Rooke'
  } else {
    stockfish = new Stockfish()
    await stockfish.init()
    sf = stockfishOpponent(stockfish)
    label = ELO !== undefined ? `Stockfish Elo ${ELO}` : `Stockfish skill ${SKILL}`
  }
  console.log(`Rooke vs ${label}, ${MS} ms/move, ${GAMES} games`)

  let total = 0
  const tally = { w: 0, d: 0, l: 0 }
  for (let g = 0; g < GAMES; g++) {
    const opening = OPENINGS[(OFFSET + (g >> 1)) % OPENINGS.length]
    const color = g % 2 === 0 ? 'w' : 'b'
    const { score, reason, moves } = await playGame(sf, opening, color)
    total += score
    if (score === 1) tally.w++
    else if (score === 0) tally.l++
    else tally.d++
    console.log(`game ${g + 1}: Rooke ${color === 'w' ? 'white' : 'black'} -> ${score} (${reason}, ${moves.length} plies)`)
    if (VERBOSE) console.log(`  ${opening} moves ${moves.join(' ')}`)
  }
  console.log(`RESULT +${tally.w} =${tally.d} -${tally.l}  score ${total}/${GAMES}  elo diff ${eloDiff(total, GAMES)}`)
  stockfish?.quit()
}

void main()
