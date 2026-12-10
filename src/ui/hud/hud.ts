import { CONFIG } from '../../config'
import { showAlert } from '../alert'
import { LOGO } from '../pixelArt'
import { AiLog } from './aiLog'
import { Clocks } from './clocks'
import { MaterialTray } from './materialTray'
import { MenuBar } from '../menuBar'
import type { Menu } from '../menuBar'
import { Sidebar } from './sidebar'
import type { SidebarEvents } from './sidebar'

export interface HudEvents extends SidebarEvents {
  onToggleDither(): void
}

interface HudOptions {
  clockSeconds: number
  /** Only the AI mode has thoughts to hide. */
  showThoughtsToggle: boolean
  /** Whether the 1-bit dither look starts out on. */
  dither: boolean
}

/** Everything drawn over the 3D scene while a game is on. */
export class Hud {
  readonly menuBar: MenuBar
  readonly sidebar: Sidebar
  readonly clocks: Clocks
  readonly material: MaterialTray
  readonly log: AiLog

  constructor(events: HudEvents, options: HudOptions) {
    this.sidebar = new Sidebar(events, { showThoughtsToggle: options.showThoughtsToggle })
    this.clocks = new Clocks(options.clockSeconds)
    this.material = new MaterialTray()
    this.log = new AiLog()
    this.menuBar = new MenuBar(buildMenus(events, options))
  }

  mount(): void {
    this.menuBar.mount()
    this.clocks.mount(this.menuBar.statusSlot)
    this.sidebar.mount()
    this.material.mount()
    this.log.mount()
  }

  /** The game has begun: Start can't be pressed again, from the sidebar or the menu. */
  markStarted(): void {
    this.sidebar.markStarted()
    this.menuBar.updateItem('start', { disabled: true })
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
