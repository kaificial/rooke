/**
 * Move quality, graded by Stockfish: average centipawn loss (ACPL).
 *
 *   npm run acpl -- --positions 80 --ms 100 --grade-depth 14
 *
 * Builds a fixed set of varied positions (opening book lines continued with
 * a few moves of a weakened Stockfish), lets each engine pick a move with the
 * same think time, and asks full-strength Stockfish how much worse the chosen
 * move is than the best one. Lower is better. Much less noisy than playing
 * games, so it finds regressions quickly.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { Game, moveFromUci, moveToUci } from '../src/core'
import { search } from '../src/engine/search'
import { TranspositionTable } from '../src/engine/transposition'
import { search as legacySearch } from './legacy/search'
import { OPENINGS } from './openings'

const args = process.argv.slice(2)
const option = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const POSITIONS = option('positions', 60)
const MS = option('ms', 100)
const GRADE_DEPTH = option('grade-depth', 14)

class Uci {
  private readonly child
  private lines: string[] = []
  private wake: (() => void) | null = null
  constructor() {
    const require = createRequire(import.meta.url)
    const findEngine = require('stockfish/scripts/findEngine.js') as (flavor: string) => string
    this.child = spawn(process.execPath, [findEngine('lite-single')], { stdio: ['pipe', 'pipe', 'inherit'] })
    createInterface({ input: this.child.stdout }).on('line', (l) => {
      this.lines.push(l)
      this.wake?.()
    })
  }
  async run(commands: string[], done: (l: string) => boolean): Promise<string[]> {
    this.lines = []
    for (const c of commands) this.child.stdin.write(c + '\n')
    for (;;) {
      const i = this.lines.findIndex(done)
      if (i >= 0) return this.lines.splice(0, i + 1)
      await new Promise<void>((r) => (this.wake = r))
    }
  }
  quit() {
    this.child.stdin.write('quit\n')
    this.child.kill()
  }
}

/** Score in centipawns for the side to move, mates mapped to ±10000. */
function lastScore(lines: string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = / score (cp|mate) (-?\d+)/.exec(lines[i])
    if (!m) continue
    const n = Number(m[2])
    return m[1] === 'cp' ? n : n > 0 ? 10000 - n : -10000 - n
  }
  return 0
}

async function main() {
  const sf = new Uci()
  await sf.run(['uci', 'setoption name Skill Level value 8', 'isready'], (l) => l === 'readyok')

  // A reproducible set of positions: each book line plus 4..14 plies of skill-8 Stockfish.
  const positions: string[] = []
  for (let i = 0; positions.length < POSITIONS; i++) {
    const game = new Game(OPENINGS[i % OPENINGS.length])
    const extra = 4 + ((i * 7) % 11)
    for (let k = 0; k < extra && !game.outcome; k++) {
      const out = await sf.run([`position fen ${game.position.toFen()}`, 'go depth 6'], (l) => l.startsWith('bestmove'))
      game.play(moveFromUci(game.position, out[out.length - 1].split(' ')[1])!)
    }
    if (!game.outcome) positions.push(game.position.toFen())
  }
  await sf.run(['setoption name Skill Level value 20', 'isready'], (l) => l === 'readyok')

  const engines: Record<string, (game: Game) => string> = {
    rooke: (g) => moveToUci(search(g.position, { maxDepth: 64, timeMs: MS, table: new TranspositionTable(20) }).move!),
    legacy: (g) => moveToUci(legacySearch(g.position, { maxDepth: 64, timeMs: MS }).move!),
  }
  const loss: Record<string, number[]> = Object.fromEntries(Object.keys(engines).map((k) => [k, []]))

  for (const fen of positions) {
    const bestLines = await sf.run([`position fen ${fen}`, `go depth ${GRADE_DEPTH}`], (l) => l.startsWith('bestmove'))
    const best = lastScore(bestLines)
    for (const [name, pick] of Object.entries(engines)) {
      const move = pick(new Game(fen))
      const after = await sf.run([`position fen ${fen} moves ${move}`, `go depth ${GRADE_DEPTH - 1}`], (l) => l.startsWith('bestmove'))
      const score = -lastScore(after)
      loss[name].push(Math.max(0, Math.min(1000, best - score)))
    }
  }
  for (const [name, list] of Object.entries(loss)) {
    const avg = list.reduce((a, b) => a + b, 0) / list.length
    const blunders = list.filter((l) => l >= 200).length
    console.log(`${name.padEnd(28)} ACPL ${avg.toFixed(1)}  blunders(>=200cp) ${blunders}/${list.length}`)
  }
  sf.quit()
}

void main()
