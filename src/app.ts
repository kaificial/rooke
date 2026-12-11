import { AiClient } from './ai/aiClient'
import { AiPlayer } from './ai/aiPlayer'
import type { EnginePlayer } from './ai/enginePlayer'
import { STOCKFISH_LEVELS, StockfishPlayer } from './ai/stockfishPlayer'
import { AiVisualizer } from './ai/visualizer'
import { CONFIG } from './config'
import { GameController } from './game/controller'
import type { GameMode } from './game/mode'
import { listenForTaps } from './game/tapInput'
import type { BoardView } from './scene/boardView'
import type { Stage } from './scene/stage'
import { Hud } from './ui/hud/hud'

const LEVEL_KEY = 'rooke.stockfishLevel'

/** The remembered Stockfish strength, or the default. */
function savedLevel() {
  let id: string | null = null
  try {
    id = localStorage.getItem(LEVEL_KEY)
  } catch {
    // Storage can be unavailable (private mode, sandboxed iframes); the default will do.
  }
  return STOCKFISH_LEVELS.find((level) => level.id === id) ?? STOCKFISH_LEVELS.find((level) => level.id === CONFIG.match.defaultLevel)!
}

/** Assembles everything a game needs for the chosen mode and starts listening for input. */
export function launchGame(mode: GameMode, stage: Stage, board: BoardView): void {
  const withEngine = mode !== 'sandbox'
  const watching = mode === 'stockfish'

  let controller: GameController | null = null
  let rooke: AiPlayer | null = null
  let stockfish: StockfishPlayer | null = null
  const level = savedLevel()

  const showSides = () => {
    if (rooke && stockfish) hud.setSides({ rooke: rooke.color, stockfish: stockfish.color })
  }

  const hud = new Hud(
    {
      onStart: () => controller?.start(),
      onExit: () => window.location.reload(),
      onToggleThoughts: () => controller?.toggleThoughts(),
      onToggleDither: () => {
        stage.setDither(!stage.dither)
        hud.setDither(stage.dither)
      },
      onStockfishLevel: (id) => {
        const chosen = STOCKFISH_LEVELS.find((l) => l.id === id)
        if (!chosen || !stockfish) return
        stockfish.setLevel(chosen)
        hud.setStockfishLevel(STOCKFISH_LEVELS, chosen.id)
        try {
          localStorage.setItem(LEVEL_KEY, chosen.id)
        } catch {
          // Not remembered; it still applies to this game.
        }
      },
      onSwapSides: () => {
        if (controller?.swapSides()) showSides()
      },
    },
    {
      clockSeconds: CONFIG.clock.seconds,
      showThoughtsToggle: withEngine,
      dither: stage.dither,
      stockfish: watching ? { levels: STOCKFISH_LEVELS, selected: level.id } : undefined,
    },
  )
  hud.mount()

  const players: EnginePlayer[] = []
  let visualizer: AiVisualizer | null = null
  if (withEngine) {
    visualizer = new AiVisualizer(stage, board)
    const thoughtsVisible = () => controller?.thoughtsVisible ?? true
    rooke = new AiPlayer({
      client: new AiClient(),
      visualizer,
      log: hud.log,
      color: watching ? CONFIG.match.rookeColor : CONFIG.ai.color,
      maxDepth: watching ? 64 : CONFIG.ai.maxDepth,
      thinkTimeMs: watching ? CONFIG.match.thinkTimeMs : CONFIG.ai.thinkTimeMs,
      thoughtsVisible,
    })
    players.push(rooke)

    if (watching) {
      stockfish = new StockfishPlayer({
        color: rooke.color === 'w' ? 'b' : 'w',
        visualizer,
        log: hud.stockfishLog ?? hud.log,
        thinkTimeMs: CONFIG.match.thinkTimeMs,
        level,
        thoughtsVisible,
      })
      players.push(stockfish)
      showSides()
    }
  }

  controller = new GameController({ board, hud, players, visualizer })
  const game = controller
  listenForTaps(stage.renderer.domElement, (x, y) => game.handleTap(x, y))
}
