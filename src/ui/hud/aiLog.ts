import type { Sentiment } from '../../ai/narrator'
import type { Color } from '../../core'
import { fromHtml, query } from '../dom'

const MAX_ENTRIES = 100

// No colour on a 1-bit screen: a glyph in the margin says how the idea went.
const MARKS: Readonly<Record<Sentiment, string>> = { good: '▲', bad: '▼', action: '►', info: '·' }

/** A chip that says which side an engine plays: paper with an ink rim for White, solid ink for Black. */
export const sideChip = (color: Color) =>
  `<span class="side-chip side-chip--${color}">${color === 'w' ? 'White' : 'Black'}</span>`

/** Scrolling commentary on what one engine is considering. */
export class AiLog {
  readonly element: HTMLElement
  private readonly entries: HTMLElement
  private readonly side: HTMLElement
  private readonly name: string
  private enabled = true
  private hasEntries = false

  /** `name` titles the window ("Rooke" becomes Rooke.log); with none it is the plain Engine.log. */
  constructor(name?: string) {
    this.name = name ?? 'Engine'
    this.element = fromHtml(`
      <section class="window ai-log" aria-label="${this.name} log">
        <div class="window__title"><span>${this.name}.log</span></div>
        <div class="log-subtitle"><span data-ref="side"></span><span>+ White ahead &middot; &minus; Black ahead</span></div>
        <div class="log-entries" data-ref="entries"></div>
      </section>
    `)
    this.entries = query(this.element, '[data-ref="entries"]')
    this.side = query(this.element, '[data-ref="side"]')
  }

  /** Shows which colour this engine plays, under the title. */
  setSide(color: Color): void {
    this.side.innerHTML = `${this.name} plays ${sideChip(color)}`
    this.element.dataset.side = color
  }

  mount(parent: HTMLElement = document.body): void {
    parent.appendChild(this.element)
    this.render()
  }

  add(text: string, sentiment: Sentiment = 'info'): void {
    const entry = document.createElement('div')
    entry.className = 'log-entry'
    const mark = document.createElement('span')
    mark.className = 'log-mark'
    mark.setAttribute('aria-hidden', 'true')
    mark.textContent = MARKS[sentiment]
    const span = document.createElement('span')
    span.className = `log-${sentiment}`
    span.textContent = text
    entry.append(mark, span)
    this.entries.appendChild(entry)
    this.entries.scrollTop = this.entries.scrollHeight

    while (this.entries.children.length > MAX_ENTRIES) this.entries.firstElementChild?.remove()

    this.hasEntries = true
    this.render()
  }

  /** Whether the log may be shown at all. It still stays hidden until there is something in it. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    this.render()
  }

  private render(): void {
    // With a side set (two engines), the window shows from the start so you know whose is whose.
    const visible = this.enabled && (this.hasEntries || this.element.dataset.side !== undefined)
    this.element.style.display = visible ? 'flex' : 'none'
  }
}
