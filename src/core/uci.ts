import { legalMoves } from './movegen'
import type { Position } from './position'
import { parseSquare, squareName } from './squares'
import type { Move, PromotionType } from './types'

/**
 * Long algebraic notation as UCI engines speak it: "e2e4", "e1g1" for castling,
 * "e7e8q" for a promotion.
 */
export function moveToUci(move: Pick<Move, 'from' | 'to' | 'promotion'>): string {
  return squareName(move.from) + squareName(move.to) + (move.promotion ?? '')
}

/** The legal move in `pos` that a UCI string names, or undefined if there is none. */
export function moveFromUci(pos: Position, text: string): Move | undefined {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) return undefined
  const from = parseSquare(text.slice(0, 2))
  const to = parseSquare(text.slice(2, 4))
  const promotion = (text[4] as PromotionType | undefined) ?? undefined
  return legalMoves(pos).find((move) => move.from === from && move.to === to && move.promotion === promotion)
}
