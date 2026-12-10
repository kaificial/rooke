import type { Sentiment } from '../../ai/narrator'
import { fromHtml, query } from '../dom'

const MAX_ENTRIES = 100

// No colour on a 1-bit screen: a glyph in the margin says how the idea went.
const MARKS: Readonly<Record<Sentiment, string>> = { good: '▲', bad: '▼', action: '►', info: '·' }

/** Scrolling commentary on what the engine is considering. */
export class AiLog {
  readonly element: HTMLElement
  private readonly entries: HTMLElement
  private enabled = true
  private hasEntries = false

  constructor() {
    this.element = fromHtml(`
      <section id="ai-log" class="window" aria-label="Engine log">
        <div class="window__title"><span>Engine.log</span></div>
        <div class="log-subtitle">+ White ahead &middot; &minus; Black ahead</div>
        <div class="log-entries" data-ref="entries"></div>
      </section>
    `)
    this.entries = query(this.element, '[data-ref="entries"]')
  }

  mount(parent: HTMLElement = document.body): void {
    parent.appendChild(this.element)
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
    this.element.style.display = this.enabled && this.hasEntries ? 'flex' : 'none'
  }
}
