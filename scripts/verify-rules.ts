/**
 * Differential test of the rules against Stockfish.
 *
 *   npx vite-node scripts/verify-rules.ts -- --games 200 --depth 3
 *
 * Plays random games from a set of tricky start positions. At every position
 * it asks Stockfish for `go perft 1` (its exact list of legal moves) and
 * compares it with Rooke's, and at every few plies it compares perft at a
 * greater depth too. It also checks the FEN Rooke writes against what
 * Stockfish reads back with `d`. Any difference is printed with the FEN.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { Position, legalMoves, moveToUci, perft } from '../src/core'

const args = process.argv.slice(2)
const option = (name: string, fallback: number): number => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const GAMES = option('games', 100)
const DEPTH = option('depth', 3)
const SEED = option('seed', 1)

const STARTS = [
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  '3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1',
  '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1',
  'r3k2r/1b4bq/8/8/8/8/7B/R3K2R w KQkq - 0 1',
  '2K2r2/4P3/8/8/8/8/8/3k4 w - - 0 1',
  '8/P1k5/K7/8/8/8/8/8 w - - 0 1',
  'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1',
]

function rng(seed: number) {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0
    return (s >>> 0) / 2 ** 32
  }
}

class Stockfish {
  private readonly child
  private lines: string[] = []
  private wake: (() => void) | null = null

  constructor() {
    const require = createRequire(import.meta.url)
    const findEngine = require('stockfish/scripts/findEngine.js') as (flavor: string) => string
    this.child = spawn(process.execPath, [findEngine('lite-single')], { stdio: ['pipe', 'pipe', 'inherit'] })
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      this.lines.push(line)
      this.wake?.()
    })
  }

  /** Sends commands and collects output until a line matches `done`. */
  async run(commands: string[], done: (line: string) => boolean): Promise<string[]> {
    this.lines = []
    for (const c of commands) this.child.stdin.write(c + '\n')
    for (;;) {
      const i = this.lines.findIndex(done)
      if (i >= 0) return this.lines.splice(0, i + 1)
      await new Promise<void>((resolve) => (this.wake = resolve))
    }
  }

  quit(): void {
    this.child.stdin.write('quit\n')
    this.child.kill()
  }
}

async function main(): Promise<void> {
  const sf = new Stockfish()
  await sf.run(['uci'], (l) => l === 'uciok')
  const random = rng(SEED)
  let positions = 0
  let deepChecks = 0
  let failures = 0

  for (let g = 0; g < GAMES; g++) {
    const pos = Position.fromFen(STARTS[g % STARTS.length])
    for (let ply = 0; ply < 120; ply++) {
      const fen = pos.toFen()
      const ours = legalMoves(pos).map(moveToUci).sort()

      const out = await sf.run([`position fen ${fen}`, 'go perft 1', 'd'], (l) => l.startsWith('Checkers:'))
      const theirs = out
        .filter((l) => /^[a-h][1-8][a-h][1-8][qrbn]?: 1$/.test(l))
        .map((l) => l.split(':')[0])
        .sort()
      const sfFen = out.find((l) => l.startsWith('Fen: '))?.slice(5)
      positions++

      if (ours.join() !== theirs.join()) {
        failures++
        const missing = theirs.filter((m) => !ours.includes(m))
        const extra = ours.filter((m) => !theirs.includes(m))
        console.log(`MOVES DIFFER ${fen}\n  missing ${missing.join(' ')}\n  extra   ${extra.join(' ')}`)
      }
      // Stockfish drops an en passant square that no pawn can use, so compare everything else exactly.
      const strip = (f = '') => f.split(' ').filter((_, i) => i !== 3).join(' ')
      if (strip(sfFen) !== strip(fen)) {
        failures++
        console.log(`FEN DIFFERS ours ${fen}\n            sf   ${sfFen}`)
      }

      if (ply % 7 === 0) {
        const res = await sf.run([`position fen ${fen}`, `go perft ${DEPTH}`], (l) => l.startsWith('Nodes searched'))
        const expected = Number(res[res.length - 1].split(':')[1])
        const got = perft(pos, DEPTH)
        deepChecks++
        if (got !== expected) {
          failures++
          console.log(`PERFT ${DEPTH} DIFFERS ${fen}: ours ${got}, stockfish ${expected}`)
        }
      }

      const moves = legalMoves(pos)
      if (moves.length === 0) break
      pos.makeMove(moves[Math.floor(random() * moves.length)])
    }
  }

  console.log(`${positions} positions, ${deepChecks} perft(${DEPTH}) checks, ${failures} differences`)
  sf.quit()
  process.exitCode = failures ? 1 : 0
}

void main()
