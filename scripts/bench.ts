/**
 * Fixed-depth benchmark: total nodes and nodes per second over a set of
 * middlegame positions. A changed node count means the search changed.
 *
 *   npx vite-node scripts/bench.ts -- --depth 8
 */
import { Position } from '../src/core'
import { search } from '../src/engine/search'
import { TranspositionTable } from '../src/engine/transposition'

const i = process.argv.indexOf('--depth')
const DEPTH = i >= 0 ? Number(process.argv[i + 1]) : 8

const FENS = [
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP1B1PPP/R2QKB1R w KQ - 0 8',
  '2r3k1/pp3ppp/4p3/3pP3/3P1n2/2P2N2/P4PPP/2R3K1 w - - 0 25',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5',
  '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
]

let nodes = 0
const started = Date.now()
for (const fen of FENS) {
  const r = search(Position.fromFen(fen), { maxDepth: DEPTH, timeMs: Infinity, table: new TranspositionTable(20) })
  nodes += r.nodes
}
const ms = Date.now() - started
console.log(`depth ${DEPTH}: ${nodes} nodes in ${ms} ms, ${Math.round((nodes / ms) * 1000)} nps`)
