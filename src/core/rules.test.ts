import { describe, expect, it } from 'vitest'
import { Game, canEverMate } from './game'
import { legalMoves, perft } from './movegen'
import { Position } from './position'
import { parseSquare } from './squares'
import { moveFromUci, moveToUci } from './uci'
import type { PromotionType } from './types'

function play(game: Game, ...moves: string[]) {
  for (const text of moves) {
    const promotion = text.length === 5 ? (text[4] as PromotionType) : undefined
    game.play({ from: parseSquare(text.slice(0, 2)), to: parseSquare(text.slice(2, 4)), promotion })
  }
}

const uciMoves = (fen: string) => legalMoves(Position.fromFen(fen)).map(moveToUci).sort()

// Martin Sedlak's tricky-position suite, at depths that keep the test quick.
// Each targets one rule that move generators commonly get wrong. The node
// counts are Stockfish's own (`go perft`); scripts/verify-rules.ts runs a much
// larger comparison against Stockfish across random games.
const TRICKY: { name: string; fen: string; depth: number; nodes: number }[] = [
  { name: 'illegal en passant (horizontal pin)', fen: '3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1', depth: 4, nodes: 10138 },
  { name: 'illegal en passant (diagonal pin)', fen: '8/8/4k3/8/2p5/8/B2P2K1/8 w - - 0 1', depth: 4, nodes: 10276 },
  { name: 'en passant capture gives check', fen: '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1', depth: 4, nodes: 13931 },
  { name: 'short castling gives check', fen: '5k2/8/8/8/8/8/8/4K2R w K - 0 1', depth: 4, nodes: 6399 },
  { name: 'long castling gives check', fen: '3k4/8/8/8/8/8/8/R3K3 w Q - 0 1', depth: 4, nodes: 7418 },
  { name: 'castling rights lost by captures', fen: 'r3k2r/1b4bq/8/8/8/8/7B/R3K2R w KQkq - 0 1', depth: 3, nodes: 27826 },
  { name: 'castling prevented by attacks', fen: 'r3k2r/8/3Q4/8/8/5q2/8/R3K2R b KQkq - 0 1', depth: 3, nodes: 50509 },
  { name: 'promote out of check', fen: '2K2r2/4P3/8/8/8/8/8/3k4 w - - 0 1', depth: 4, nodes: 19174 },
  { name: 'discovered check', fen: '8/8/1P2K3/8/2n5/1q6/8/5k2 b - - 0 1', depth: 4, nodes: 31961 },
  { name: 'promote to give check', fen: '4k3/1P6/8/8/8/8/K7/8 w - - 0 1', depth: 5, nodes: 38983 },
  { name: 'underpromote to give check', fen: '8/P1k5/K7/8/8/8/8/8 w - - 0 1', depth: 5, nodes: 18135 },
  { name: 'self stalemate', fen: 'K1k5/8/P7/8/8/8/8/8 w - - 0 1', depth: 6, nodes: 2217 },
  { name: 'stalemate and checkmate', fen: '8/k1P5/8/1K6/8/8/8/8 w - - 0 1', depth: 6, nodes: 43261 },
  { name: 'stalemate and checkmate, black', fen: '8/8/2k5/5q2/5n2/8/5K2/8 b - - 0 1', depth: 3, nodes: 6559 },
  { name: 'position 6', fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', depth: 3, nodes: 89890 },
]

describe('perft, tricky positions', () => {
  for (const { name, fen, depth, nodes } of TRICKY) {
    it(name, () => {
      expect(perft(Position.fromFen(fen), depth)).toBe(nodes)
    })
  }
})

describe('castling', () => {
  it('is not allowed out of check', () => {
    expect(uciMoves('4r2k/8/8/8/8/8/8/R3K2R w KQ - 0 1')).not.toContain('e1g1')
    expect(uciMoves('4r2k/8/8/8/8/8/8/R3K2R w KQ - 0 1')).not.toContain('e1c1')
  })

  it('is not allowed into check', () => {
    expect(uciMoves('6rk/8/8/8/8/8/8/R3K2R w KQ - 0 1')).not.toContain('e1g1')
    expect(uciMoves('6rk/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toContain('e1c1')
  })

  it('may go queenside when only b1 is attacked: the rook passes b1, the king does not', () => {
    expect(uciMoves('1r5k/8/8/8/8/8/8/R3K3 w Q - 0 1')).toContain('e1c1')
  })

  it('needs every square between king and rook empty', () => {
    expect(uciMoves('7k/8/8/8/8/8/8/RN2K3 w Q - 0 1')).not.toContain('e1c1')
  })

  it('is lost for good once the king or rook moves, even if they come back', () => {
    const game = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
    play(game, 'h1h2', 'a8a7', 'h2h1', 'a7a8')
    expect(game.position.toFen().split(' ')[2]).toBe('Qk')
    play(game, 'e1d1', 'e8d8', 'd1e1', 'd8e8')
    expect(game.position.toFen().split(' ')[2]).toBe('-')
  })

  it('is lost when the rook is captured on its home square', () => {
    const game = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
    play(game, 'a1a8')
    expect(game.position.toFen().split(' ')[2]).toBe('Kk')
  })

  it('moves the rook too, and unmaking puts both back', () => {
    const pos = Position.fromFen('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1')
    const before = pos.toFen()
    pos.makeMove(moveFromUci(pos, 'e8c8')!)
    expect(pos.toFen()).toBe('2kr3r/8/8/8/8/8/8/R3K2R w KQ - 1 2')
    pos.unmakeMove()
    expect(pos.toFen()).toBe(before)
  })
})

describe('en passant', () => {
  it('is only possible on the very next move', () => {
    const game = new Game()
    play(game, 'e2e4', 'a7a6', 'e4e5', 'd7d5')
    expect(game.findLegal(parseSquare('e5'), parseSquare('d6'))?.enPassant).toBe(true)
    play(game, 'h2h3', 'h7h6')
    expect(game.findLegal(parseSquare('e5'), parseSquare('d6'))).toBeUndefined()
  })

  it('is illegal when it would expose the king along the rank', () => {
    expect(uciMoves('8/8/8/KPp4r/8/8/8/7k w - c6 0 1')).not.toContain('b5c6')
  })
})

describe('promotion', () => {
  it('offers all four pieces, also when capturing', () => {
    const moves = uciMoves('1n5k/P7/8/8/8/8/8/K7 w - - 0 1')
    for (const piece of 'qrbn') {
      expect(moves).toContain(`a7a8${piece}`)
      expect(moves).toContain(`a7b8${piece}`)
    }
  })

  it('never lets a pawn stay a pawn on the last rank', () => {
    expect(uciMoves('7k/P7/8/8/8/8/8/K7 w - - 0 1')).not.toContain('a7a8')
  })
})

describe('FEN input', () => {
  it('drops castling rights the position cannot have', () => {
    // No rook on h1, king not on e8.
    const pos = Position.fromFen('4k3/8/8/8/8/8/8/R3K3 w KQkq - 0 1')
    expect(pos.toFen().split(' ')[2]).toBe('Q')
    expect(uciMoves('4k3/8/8/8/8/8/8/R3K3 w KQkq - 0 1')).not.toContain('e1g1')
  })

  it('ignores an en passant square that no double push could have made', () => {
    // There is no black pawn on d5, so d6 can't be a target.
    const pos = Position.fromFen('4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1')
    expect(pos.epSquare).toBe(-1)
    expect(uciMoves('4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1')).not.toContain('e5d6')
  })
})

describe('repetition', () => {
  it('treats positions that differ only by an unusable en passant square as the same', () => {
    // After 1.e4 no black pawn can take en passant, so the position matches one reached without the double push.
    const viaDouble = new Game()
    play(viaDouble, 'e2e4')
    const viaFen = new Position()
    Object.assign(viaFen, Position.fromFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'))
    expect(viaDouble.position.key()).toBe(viaFen.key())
    expect([viaDouble.position.hashLo, viaDouble.position.hashHi]).toEqual([viaFen.hashLo, viaFen.hashHi])
  })

  it('counts a position with a legal en passant capture as different', () => {
    const game = new Game('4k3/8/8/8/4p3/8/3P4/4K1Nn w - - 0 1')
    play(game, 'd2d4') // black may now take exd3 e.p.
    const withEp = game.position.key()
    play(game, 'h1g3', 'g1h3', 'g3h1', 'h3g1') // same placement, en passant chance gone
    expect(game.position.key()).not.toBe(withEp)
  })

  it('needs the same side to move', () => {
    const game = new Game('4k3/8/8/8/8/8/8/R3K3 w - - 0 1')
    play(game, 'a1a2', 'e8e7', 'a2a1', 'e7e8', 'a1a2', 'e8e7', 'a2a1', 'e7e8')
    expect(game.outcome).toEqual({ kind: 'draw', reason: 'repetition' })
  })

  it('is not fooled by a lost castling right: the first position does not count again', () => {
    const game = new Game('r3k3/8/8/8/8/8/8/4K2R w Kq - 0 1')
    play(game, 'h1h2', 'a8a7', 'h2h1', 'a7a8', 'h1h2', 'a8a7', 'h2h1', 'a7a8')
    // The start had rights Kq and later visits have none, so the start placement
    // has occurred only twice (not three times) by now.
    expect(game.outcome).toBeNull()
    play(game, 'h1h2', 'a8a7') // the rights-free position after ...Ra7 now occurs a third time
    expect(game.outcome).toEqual({ kind: 'draw', reason: 'repetition' })
  })
})

describe('end of game', () => {
  it('lets checkmate on the hundredth half-move win rather than draw', () => {
    const game = new Game('7k/8/6K1/8/8/8/8/R7 w - - 99 80')
    play(game, 'a1a8')
    expect(game.outcome).toEqual({ kind: 'checkmate', winner: 'w' })
  })

  it('knows which material can never mate', () => {
    const drawn = [
      '8/8/8/4k3/8/8/8/4K3 w - - 0 1', // K v K
      '8/8/8/4k3/8/8/8/4KN2 w - - 0 1', // K+N v K
      '8/8/8/4k3/8/8/8/4KB2 w - - 0 1', // K+B v K
      '8/8/8/4kb2/8/8/8/4KB2 w - - 0 1', // bishops on the same color
    ]
    for (const fen of drawn) expect(new Game(fen).outcome, fen).toEqual({ kind: 'draw', reason: 'insufficient-material' })

    const playable = [
      '8/8/8/4k3/8/8/8/3NKN2 w - - 0 1', // two knights: mate is possible with help
      '8/8/8/4k1b1/8/8/8/4KB2 w - - 0 1', // bishops on opposite colors
      '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', // a pawn
    ]
    for (const fen of playable) expect(new Game(fen).outcome, fen).toBeNull()
  })

  it('scores a flag fall as a draw when the opponent could never mate', () => {
    expect(new Game('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1').flag('w')).toEqual({ kind: 'draw', reason: 'timeout-vs-insufficient' })
    expect(new Game('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1').flag('b')).toEqual({ kind: 'timeout', winner: 'w' })
    expect(new Game('8/8/8/4k3/8/8/4P3/4KN2 b - - 0 1').flag('w')).toEqual({ kind: 'draw', reason: 'timeout-vs-insufficient' })
  })

  it('judges mating potential like FIDE does', () => {
    const can = (fen: string, color: 'w' | 'b') => canEverMate(Position.fromFen(fen), color)
    expect(can('8/8/8/4k3/8/8/8/4KN2 w - - 0 1', 'w')).toBe(false) // K+N v K
    expect(can('8/8/8/4k3/4p3/8/8/4KN2 w - - 0 1', 'w')).toBe(true) // K+N v K+P: the pawn can box its king in
    expect(can('8/8/8/4k3/4p3/8/8/4KB2 w - - 0 1', 'w')).toBe(true) // K+B v K+P
    expect(can('8/8/8/4kb2/8/8/8/4KB2 w - - 0 1', 'w')).toBe(false) // same-colored bishops only
    expect(can('8/8/8/4k1b1/8/8/8/4KB2 w - - 0 1', 'w')).toBe(true) // opposite-colored bishop can block
    expect(can('8/8/8/4k3/8/8/8/2B1KB2 w - - 0 1', 'w')).toBe(true) // two bishops of both colors
  })
})

describe('UCI notation', () => {
  it('round-trips moves, including castling and promotion', () => {
    const pos = Position.fromFen('r3k2r/1P6/8/8/8/8/8/R3K2R w KQkq - 0 1')
    for (const text of ['e1g1', 'e1c1', 'b7b8q', 'b7a8n']) {
      const move = moveFromUci(pos, text)
      expect(move, text).toBeDefined()
      expect(moveToUci(move!)).toBe(text)
    }
    expect(moveFromUci(pos, 'b7b8')).toBeUndefined()
    expect(moveFromUci(pos, 'e1e3')).toBeUndefined()
  })
})
