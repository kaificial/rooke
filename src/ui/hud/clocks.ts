import type { Color } from '../../core'
import { sideChip } from './aiLog'
import { fromHtml, query } from '../dom'

export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, totalSeconds)
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

/** The two countdowns, shown at the right end of the menu bar. The running one is inverted. */
export class Clocks {
  readonly element: HTMLElement
  private readonly sides: Record<Color, HTMLElement>
  private readonly values: Record<Color, HTMLElement>

  private readonly labels: Record<Color, HTMLElement>

  constructor(initialSeconds: number) {
    this.element = fromHtml(`
      <div id="clocks" aria-label="Clocks">
        <div class="clock" data-side="w"><span class="clock__label" data-label="w">White</span><span class="clock__value" data-color="w"></span></div>
        <div class="clock" data-side="b"><span class="clock__label" data-label="b">Black</span><span class="clock__value" data-color="b"></span></div>
      </div>
    `)
    this.labels = {
      w: query(this.element, '[data-label="w"]'),
      b: query(this.element, '[data-label="b"]'),
    }
    this.sides = {
      w: query(this.element, '[data-side="w"]'),
      b: query(this.element, '[data-side="b"]'),
    }
    this.values = {
      w: query(this.element, '[data-color="w"]'),
      b: query(this.element, '[data-color="b"]'),
    }
    this.setTime('w', initialSeconds)
    this.setTime('b', initialSeconds)
  }

  mount(parent: HTMLElement = document.body): void {
    parent.appendChild(this.element)
  }

  /** Names each clock, e.g. "Rooke" and "Stockfish" when two engines play. */
  /** Names each clock after the engine on that side, with a chip for its colour. */
  setNames(names: Record<Color, string>): void {
    for (const color of ['w', 'b'] as const) this.labels[color].innerHTML = `${names[color]} ${sideChip(color)}`
  }

  setTime(color: Color, seconds: number): void {
    this.values[color].textContent = formatClock(seconds)
  }

  /** Highlights the clock that is running. Pass null when neither is. */
  setActive(color: Color | null): void {
    this.sides.w.classList.toggle('active', color === 'w')
    this.sides.b.classList.toggle('active', color === 'b')
  }
}
