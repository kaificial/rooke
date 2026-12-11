import { Game, moveFromUci } from '../src/core'

/** Short, balanced opening lines (UCI), so a match isn't the same game over and over. */
const LINES = [
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6',
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6',
  'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6',
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5',
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6',
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6',
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4',
  'c2c4 e7e5 b1c3 g8f6 g2g3 d7d5',
  'g1f3 d7d5 g2g3 g8f6 f1g2 e7e6',
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6',
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4',
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5',
  'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6',
  'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6',
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6',
  'd2d4 g8f6 g1f3 e7e6 c1g5 h7h6',
]

export const OPENINGS: string[] = LINES.map((line) => {
  const game = new Game()
  for (const uci of line.split(' ')) {
    const move = moveFromUci(game.position, uci)
    if (!move) throw new Error(`Bad opening move ${uci} in "${line}"`)
    game.play(move)
  }
  return game.position.toFen()
})
