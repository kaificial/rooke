import type { Color, PlayedMove, PromotionType } from '../../core'
import { showAlert } from '../alert'
import { fromHtml, query } from '../dom'
import { PIECES } from '../pixelArt'

export interface SidebarEvents {
  onStart(): void
  onExit(): void
  onToggleThoughts(): void
}

const PROMOTION_CHOICES: { type: PromotionType; label: string }[] = [
  { type: 'q', label: 'Queen' },
  { type: 'r', label: 'Rook' },
  { type: 'b', label: 'Bishop' },
  { type: 'n', label: 'Knight' },
]

/** Match panel: start/exit, status line, move list and the thought toggle. Promotion is asked in a dialog. */
export class Sidebar {
  readonly element: HTMLElement
  private readonly startButton: HTMLButtonElement
  private readonly thoughtsButton: HTMLButtonElement
  private readonly status: HTMLElement
  private readonly moveList: HTMLElement

  constructor(events: SidebarEvents, options: { showThoughtsToggle: boolean }) {
    this.element = fromHtml(`
      <aside id="ui-sidebar" class="window" aria-label="Match">
        <div class="window__title"><span>Match</span></div>
        <div class="window__body">
        <div class="sidebar-actions">
          <button data-ref="start" class="btn btn--default">Start</button>
          <button data-ref="exit" class="btn">Exit</button>
        </div>
        <div class="status" data-ref="status"></div>
        <div id="move-history">
          <table>
            <thead><tr><th>#</th><th>W</th><th>B</th></tr></thead>
            <tbody data-ref="moves"></tbody>
          </table>
        </div>
        <div class="sidebar-section" data-ref="thoughts-section">
          <button data-ref="thoughts" class="btn" aria-pressed="false">Hide AI Thoughts</button>
        </div>
        </div>
      </aside>
    `)

    this.startButton = query(this.element, '[data-ref="start"]')
    this.thoughtsButton = query(this.element, '[data-ref="thoughts"]')
    this.status = query(this.element, '[data-ref="status"]')
    this.moveList = query(this.element, '[data-ref="moves"]')

    if (!options.showThoughtsToggle) query(this.element, '[data-ref="thoughts-section"]').hidden = true

    this.startButton.addEventListener('click', events.onStart)
    this.thoughtsButton.addEventListener('click', events.onToggleThoughts)
    query(this.element, '[data-ref="exit"]').addEventListener('click', events.onExit)
  }

  mount(parent: HTMLElement = document.body): void {
    parent.appendChild(this.element)
    this.element.style.display = 'block'
  }

  setStatus(text: string): void {
    this.status.textContent = text
  }

  markStarted(): void {
    this.startButton.textContent = 'Game in progress'
    this.startButton.disabled = true
  }

  setThoughtsShown(shown: boolean): void {
    this.thoughtsButton.textContent = shown ? 'Hide AI Thoughts' : 'Show AI Thoughts'
    this.thoughtsButton.setAttribute('aria-pressed', String(!shown))
  }

  addMove(played: Pick<PlayedMove, 'san' | 'color' | 'moveNumber'>): void {
    if (played.color === 'w') {
      const row = document.createElement('tr')
      for (const text of [`${played.moveNumber}.`, played.san, '']) {
        const cell = document.createElement('td')
        cell.textContent = text
        row.appendChild(cell)
      }
      this.moveList.appendChild(row)
    } else {
      const last = this.moveList.lastElementChild
      if (last) last.children[2].textContent = played.san
    }
    this.moveList.parentElement?.parentElement?.scrollTo({ top: Number.MAX_SAFE_INTEGER })
  }

  /** Asks which piece the pawn becomes, in a dialog, and resolves with the choice. */
  askPromotion(_color: Color): Promise<PromotionType> {
    return showAlert({
      title: 'Pawn promotion',
      message: 'Your pawn reached the last rank. Promote it to:',
      icon: PIECES.p,
      buttons: PROMOTION_CHOICES.map(({ type, label }) => ({
        label,
        value: type,
        icon: PIECES[type],
        isDefault: type === 'q',
      })),
    })
  }
}
