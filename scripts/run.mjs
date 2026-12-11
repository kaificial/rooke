// Bundles a TypeScript tool with esbuild and runs it in plain Node.
//
//   node scripts/run.mjs scripts/match.ts --games 20
//
// Bundling matters for the engine tools: loaders that run TypeScript on the fly
// (vite-node, tsx) turn every imported binding into a property lookup, which
// made the engine several times slower than it is in the real, bundled app.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [entry, ...args] = process.argv.slice(2)
if (!entry) {
  console.error('usage: node scripts/run.mjs <script.ts> [args...]')
  process.exit(1)
}
const outDir = join('node_modules', '.cache', 'rooke-tools')
mkdirSync(outDir, { recursive: true })
// One file per run, so several runs can bundle at once without clobbering each other.
const outfile = join(outDir, `${basename(entry).replace(/\.ts$/, '')}-${process.pid}.mjs`)
await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile,
  logLevel: 'warning',
  // The stockfish package is CommonJS and loads its engine by path at runtime.
  external: ['stockfish'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
})
const result = spawnSync(process.execPath, [outfile, ...args], { stdio: 'inherit' })
rmSync(outfile, { force: true })
process.exit(result.status ?? 1)
