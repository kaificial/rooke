export const BOUND_EXACT = 1
export const BOUND_LOWER = 2 // the real score is at least this (a cutoff happened)
export const BOUND_UPPER = 3 // the real score is at most this (nothing beat alpha)
const EMPTY = 0

/**
 * Remembers what the search already worked out about positions it has seen,
 * so it doesn't redo the same work when different move orders reach the same
 * position, and so the best move from the previous, shallower pass can be
 * tried first.
 *
 * Entries live in parallel typed arrays instead of objects, which keeps lookups
 * allocation-free. Positions are found by their Zobrist hash. Each entry
 * remembers which search wrote it, so results left over from earlier moves of
 * the game give way to fresh ones.
 */
export class TranspositionTable {
  readonly keyLo: Int32Array
  readonly keyHi: Int32Array
  readonly score: Int32Array
  /** The best move, encoded as in board.ts; 0 for none. */
  readonly move: Int32Array
  readonly depth: Int8Array
  readonly bound: Uint8Array
  private readonly age: Uint8Array
  private readonly mask: number
  private generation = 0

  /** `sizeBits`: the table holds 2^sizeBits entries (about 19 bytes each). */
  constructor(sizeBits = 20) {
    const size = 1 << sizeBits
    this.mask = size - 1
    this.keyLo = new Int32Array(size)
    this.keyHi = new Int32Array(size)
    this.score = new Int32Array(size)
    this.move = new Int32Array(size)
    this.depth = new Int8Array(size)
    this.bound = new Uint8Array(size)
    this.age = new Uint8Array(size)
  }

  clear(): void {
    this.bound.fill(EMPTY)
  }

  /** Call once per search, so entries from older searches can be told apart. */
  newSearch(): void {
    this.generation = (this.generation + 1) & 255
  }

  /** Index of the entry for this position, or -1 if it isn't stored. */
  probe(lo: number, hi: number): number {
    const index = lo & this.mask
    return this.bound[index] !== EMPTY && this.keyLo[index] === lo && this.keyHi[index] === hi ? index : -1
  }

  store(lo: number, hi: number, depth: number, score: number, bound: number, move: number): void {
    const index = lo & this.mask
    const occupied = this.bound[index] !== EMPTY
    const same = occupied && this.keyLo[index] === lo && this.keyHi[index] === hi
    // A deeper result from this same search, about another position, is worth more than this one.
    if (occupied && !same && this.age[index] === this.generation && this.depth[index] > depth + 1) return
    // For the same position, keep a deeper result from this search unless this one is exact.
    if (same && this.age[index] === this.generation && this.depth[index] > depth && bound !== BOUND_EXACT) return

    this.keyLo[index] = lo
    this.keyHi[index] = hi
    this.score[index] = score
    this.depth[index] = depth
    this.bound[index] = bound
    this.age[index] = this.generation
    // Keep the old best move if this search didn't find one.
    if (move !== 0 || !same) this.move[index] = move
  }
}
