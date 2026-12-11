import { describe, expect, it } from 'vitest'
import { Game, Position, legalMoves, moveToUci as coreUci, perft } from '../core'
import { parseInfo } from '../ai/stockfishPlayer'
import { Board, boardLegalMoves, boardPerft, encodeMove, moveToUci } from './board'
import { MATE, isMateScore, mateIn } from './score'

const FENS = [
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1',
]

function rng(seed: number) {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0
    return (s >>> 0) / 2 ** 32
  }
}

describe('engine board', () => {
  it('agrees with core on perft', () => {
    for (const fen of FENS) {
      expect(boardPerft(Board.fromFen(fen), 3), fen).toBe(perft(Position.fromFen(fen), 3))
    }
  })

  it('agrees with core on legal moves and hashes through random games, and unmakes cleanly', () => {
    const random = rng(42)
    for (const fen of FENS) {
      for (let g = 0; g < 10; g++) {
        const pos = Position.fromFen(fen)
        const board = Board.fromFen(fen)
        const startHash = [board.hashLo, board.hashHi]
        let plies = 0
        for (; plies < 80; plies++) {
          const ours = boardLegalMoves(board).map(moveToUci).sort()
          const theirs = legalMoves(pos).map(coreUci).sort()
          expect(ours, pos.toFen()).toEqual(theirs)
          expect([board.hashLo, board.hashHi], pos.toFen()).toEqual([pos.hashLo, pos.hashHi])
          if (ours.length === 0) break
          const text = ours[Math.floor(random() * ours.length)]
          const coreMove = legalMoves(pos).find((m) => coreUci(m) === text)!
          pos.makeMove(coreMove)
          board.make(boardLegalMoves(board).find((m) => moveToUci(m) === text)!)
        }
        for (let i = 0; i < plies; i++) board.unmake()
        expect([board.hashLo, board.hashHi]).toEqual(startHash)
        expect(board.mg[0] - board.mg[1]).toBe(Board.fromFen(fen).mg[0] - Board.fromFen(fen).mg[1])
      }
    }
  })

  it('sees repetitions against the game history', () => {
    const game = new Game()
    for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8']) game.play(legalMoves(game.position).find((x) => coreUci(x) === m)!)
    const board = Board.fromPosition(game.position)
    board.setHistory(game.previousPositionHashes())
    expect(board.isRepetition()).toBe(true)
  })

  it('scores exchanges with SEE', () => {
    // Rook takes a pawn defended by a pawn: wins 100, loses 500.
    const defended = Board.fromFen('4k3/8/3p4/4p3/8/8/8/4RK2 w - - 0 1')
    expect(defended.see(encodeMove(60, 28))).toBe(100 - 500)
    // An undefended pawn is simply won.
    const free = Board.fromFen('4k3/8/8/4p3/8/8/8/4RK2 w - - 0 1')
    expect(free.see(encodeMove(60, 28))).toBe(100)
    // A battery: rook takes, gets recaptured by the rook, queen behind takes back. +100 - 500 + 500 = 100.
    const battery = Board.fromFen('4r1k1/8/8/4p3/8/8/4R3/4QK2 w - - 0 1')
    expect(battery.see(encodeMove(52, 28))).toBe(100)
  })
})

describe('Stockfish info lines', () => {
  it('reads depth, score and line, from white’s point of view', () => {
    const pos = Position.start()
    const info = parseInfo('info depth 12 seldepth 16 multipv 1 score cp 31 nodes 9000 pv e2e4 e7e5 g1f3', pos)!
    expect(info.depth).toBe(12)
    expect(info.score).toBe(31)
    expect(info.pv.map(coreUci)).toEqual(['e2e4', 'e7e5', 'g1f3'])

    const black = Position.fromFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')
    expect(parseInfo('info depth 5 score cp 20 pv e7e5', black)!.score).toBe(-20)
  })

  it('turns mate scores into the engine’s mate scale', () => {
    const pos = Position.fromFen('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1')
    const info = parseInfo('info depth 3 score mate 1 pv a1a8', pos)!
    expect(isMateScore(info.score)).toBe(true)
    expect(info.score).toBe(MATE - 1)
    expect(mateIn(info.score)).toBe(1)
  })
})
