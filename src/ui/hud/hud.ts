import { CONFIG } from '../../config'
import { showAlert } from '../alert'
import { LOGO } from '../pixelArt'
import { AiLog } from './aiLog'
import type { Color } from '../../core'
import { Clocks } from './clocks'
import { MaterialTray } from './materialTray'
import { MenuBar } from '../menuBar'
import type { Menu } from '../menuBar'
import { Sidebar } from './sidebar'
import type { SidebarEvents } from './sidebar'

export interface HudEvents extends SidebarEvents {
  onToggleDither(): void
  /** Rooke vs Stockfish only: pick Stockfish's strength. */
  onStockfishLevel?(id: string): void
  /** Rooke vs Stockfish only: trade sides before the game starts. */
  onSwapSides?(): void
}

interface HudOptions {
  clockSeconds: number
  /** Only modes with an engine have thoughts to hide. */
  showThoughtsToggle: boolean
  /** Whether the 1-bit dither look starts out on. */
  dither: boolean
  /** Rooke vs Stockfish: the strength presets and the one chosen. */
  stockfish?: { levels: readonly { id: string; label: string }[]; selected: string }
}

/** The two engines in a Rooke vs Stockfish game. */
export interface Sides {
  rooke: Color
  stockfish: Color
}

/** Everything drawn over the 3D scene while a game is on. */
export class Hud {
  readonly menuBar: MenuBar
  readonly sidebar: Sidebar
  readonly clocks: Clocks
  readonly material: MaterialTray
  /** Rooke's thoughts (or the one engine's, in Versus AI). */
  readonly log: AiLog
  /** Stockfish's thoughts, in its own window. Only in Rooke vs Stockfish. */
  readonly stockfishLog: AiLog | null
  private readonly logStack: HTMLElement

  constructor(events: HudEvents, options: HudOptions) {
    this.sidebar = new Sidebar(events, { showThoughtsToggle: options.showThoughtsToggle })
    this.clocks = new Clocks(options.clockSeconds)
    this.material = new MaterialTray()
    const watching = options.stockfish !== undefined
    this.log = new AiLog(watching ? 'Rooke' : undefined)
    this.stockfishLog = watching ? new AiLog('Stockfish') : null
    this.logStack = document.createElement('div')
    this.logStack.id = 'ai-logs'
    this.menuBar = new MenuBar(buildMenus(events, options))
  }

  mount(): void {
    this.menuBar.mount()
    this.clocks.mount(this.menuBar.statusSlot)
    this.sidebar.mount()
    this.material.mount()
    document.body.appendChild(this.logStack)
    this.log.mount(this.logStack)
    this.stockfishLog?.mount(this.logStack)
  }

  /** Labels the clocks and logs with who plays which colour, White's log on top. */
  setSides(sides: Sides): void {
    this.clocks.setNames({ [sides.rooke]: 'Rooke', [sides.stockfish]: 'Stockfish' } as Record<Color, string>)
    this.log.setSide(sides.rooke)
    this.stockfishLog?.setSide(sides.stockfish)
    if (this.stockfishLog) this.logStack.classList.toggle('ai-logs--flip', sides.stockfish === 'w')
  }

  setLogsEnabled(enabled: boolean): void {
    this.log.setEnabled(enabled)
    this.stockfishLog?.setEnabled(enabled)
  }

  /** The game has begun: Start can't be pressed again, from the sidebar or the menu. */
  markStarted(): void {
    this.sidebar.markStarted()
    this.menuBar.updateItem('start', { disabled: true })
    this.menuBar.updateItem('swap', { disabled: true })
  }

  /** Ticks the chosen Stockfish strength in its menu. */
  setStockfishLevel(levels: readonly { id: string }[], selected: string): void {
    for (const level of levels) this.menuBar.updateItem(`level-${level.id}`, { checked: level.id === selected })
  }

  setThoughtsShown(shown: boolean): void {
    this.sidebar.setThoughtsShown(shown)
    this.menuBar.updateItem('thoughts', { checked: shown })
  }

  setDither(on: boolean): void {
    this.menuBar.updateItem('dither', { checked: on })
  }

  /** Puts up a notice the player has to dismiss, e.g. how the game ended. */
  announce(message: string): Promise<void> {
    return showAlert({ title: 'Game over', message, buttons: [{ label: 'OK', value: undefined, isDefault: true }], cancelValue: undefined })
  }
}

function buildMenus(events: HudEvents, options: HudOptions): Menu[] {
  const view: Menu = { label: 'View', items: [] }
  if (options.showThoughtsToggle) {
    view.items.push({ id: 'thoughts', label: 'AI Thoughts', checked: true, action: events.onToggleThoughts })
  }
  view.items.push({ id: 'dither', label: '1-Bit Dither', checked: options.dither, action: events.onToggleDither })

  const menus: Menu[] = [
    {
      label: 'Game',
      items: [
        { id: 'start', label: 'Start', action: events.onStart },
        { id: 'exit', label: 'Exit to Title', action: events.onExit },
      ],
    },
  ]
  menus.push(view)
  if (options.stockfish) {
    const { levels, selected } = options.stockfish
    menus.push({
      label: 'Stockfish',
      items: [
        ...levels.map((level) => ({
          id: `level-${level.id}`,
          label: level.label,
          checked: level.id === selected,
          action: () => events.onStockfishLevel?.(level.id),
        })),
        { id: 'swap', label: 'Swap Sides', action: () => events.onSwapSides?.() },
      ],
    })
  }
  menus.push({
    label: 'Engine',
    items: [
      {
        id: 'about',
        label: 'About Rooke…',
        action: () => {
          void showAlert({
            title: 'About Rooke',
            icon: LOGO,
            message: 'A 3D chess engine that shows its work. Source on GitHub.',
            buttons: [
              { label: 'GitHub', value: 'github' as const },
              { label: 'OK', value: 'ok' as const, isDefault: true },
            ],
            cancelValue: 'ok' as const,
          }).then((choice) => {
            if (choice === 'github') window.open(CONFIG.links.github, '_blank', 'noopener')
          })
        },
      },
    ],
  })
  return menus
}
