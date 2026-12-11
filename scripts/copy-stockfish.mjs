// Copies the Stockfish engine (lite, single-threaded WASM build) from the
// `stockfish` package into public/stockfish/, where the browser loads it as a
// Web Worker for the "Rooke vs Stockfish" mode. Runs after `npm install`.
//
// The single-threaded build needs no cross-origin isolation headers, so it
// works on any static host. Stockfish is GPL-3.0; its license travels with it.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
let packageDir
try {
  packageDir = dirname(require.resolve('stockfish/package.json'))
} catch {
  console.warn('[copy-stockfish] the stockfish package is not installed; the Stockfish mode will be unavailable')
  process.exit(0)
}

const target = join('public', 'stockfish')
mkdirSync(target, { recursive: true })
const files = [
  ['bin/stockfish-19-lite-single.js', 'stockfish.js'],
  ['bin/stockfish-19-lite-single.wasm', 'stockfish.wasm'],
  ['Copying.txt', 'COPYING.txt'],
]
for (const [from, to] of files) {
  const source = join(packageDir, from)
  if (!existsSync(source)) {
    console.warn(`[copy-stockfish] missing ${from} in the stockfish package`)
    continue
  }
  copyFileSync(source, join(target, to))
}
console.log('[copy-stockfish] copied Stockfish into public/stockfish/')
