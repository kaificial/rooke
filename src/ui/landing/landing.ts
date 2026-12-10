import { CONFIG } from '../../config'
import type { GameMode } from '../../game/mode'
import { fromHtml, query } from '../dom'
import { LOGO, PIECES, spriteSvg } from '../pixelArt'
import { mountDitherRook } from './ditherRook'
import type { MatrixSize } from './ditherRook'
import { EngineDemo } from './engineDemo'

const FADE_OUT_MS = 420

const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}`
const timeOfDay = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const MARKUP = `
  <div id="landing-page">
    <div class="grid-overlay" aria-hidden="true"><div class="grid-overlay__cols">${'<span></span>'.repeat(12)}</div></div>

    <header class="lp-header">
      <a class="lp-brand" href="#lp-top" aria-label="Rooke, back to top">
        ${spriteSvg(LOGO, { className: 'logo-mark' })}
        <span class="lp-brand__name">Rooke</span>
      </a>
      <nav class="lp-nav" aria-label="Site">
        <a href="#lp-engine">Engine</a>
        <a href="${CONFIG.links.github}#readme" target="_blank" rel="noopener">Read me ↗</a>
        <a href="${CONFIG.links.github}" target="_blank" rel="noopener">GitHub ↗</a>
        <a href="${CONFIG.links.portfolio}" target="_blank" rel="noopener">Portfolio ↗</a>
      </nav>
      <div class="lp-header__time" data-ref="time"></div>
    </header>

    <main>
      <section class="lp-hero" id="lp-top">
        <div class="lp-hero__copy">
          <p class="eyebrow"><span>Rooke</span><span>3D chess engine</span><span>v2</span></p>
          <h1>A chess engine that <em>shows its work.</em></h1>
          <p class="lede">
            Every move it weighs is drawn on the board, the line it is calculating
            is traced in wireframe, and a running log says what it thinks of each idea.
          </p>

          <div class="modes" role="group" aria-label="Choose a mode">
            <button class="mode" data-mode="ai">
              <span class="mode__index">01</span>
              <span class="mode__title">Versus AI</span>
              <span class="mode__desc">You play white. The engine thinks out loud.</span>
              ${spriteSvg(PIECES.n, { className: 'mode__art' })}
              <kbd class="mode__key">A</kbd>
            </button>
            <button class="mode" data-mode="sandbox">
              <span class="mode__index">02</span>
              <span class="mode__title">Sandbox</span>
              <span class="mode__desc">Move both sides yourself. No engine.</span>
              ${spriteSvg(PIECES.p, { className: 'mode__art' })}
              <kbd class="mode__key">S</kbd>
            </button>
          </div>
          <p class="hint">Press <kbd>A</kbd> or <kbd>S</kbd> to start · <kbd>G</kbd> shows the grid</p>
        </div>

        <figure class="fig fig--rook">
          <figcaption class="fig__head"><span>Fig. 01</span><span>Rook, lathe-shaded, ordered dither</span></figcaption>
          <div class="fig__frame">
            <i class="tick tick--tl"></i><i class="tick tick--tr"></i><i class="tick tick--bl"></i><i class="tick tick--br"></i>
            <canvas data-ref="rook" role="img" aria-label="A rook drawn in dithered pixels, lit from where your pointer is"></canvas>
            <span class="fig__readout" data-ref="light" aria-hidden="true"></span>
          </div>
          <div class="fig__controls">
            <div class="segmented" role="group" aria-label="Dither matrix">
              <button data-matrix="2" aria-pressed="false">2×2</button>
              <button data-matrix="4" aria-pressed="true">4×4</button>
              <button data-matrix="8" aria-pressed="false">8×8</button>
            </div>
            <span class="fig__note">Bayer matrix · move the pointer to light it</span>
          </div>
        </figure>
      </section>

      <section class="lp-engine" id="lp-engine" aria-labelledby="lp-engine-title">
        <div class="section-head">
          <span class="section-head__index">02</span>
          <h2 id="lp-engine-title">Watch it think</h2>
          <p>The real engine, running in a worker in your browser, playing itself. Same search, same narration as the game.</p>
        </div>

        <div class="demo" data-ref="demo">
          <figure class="fig fig--board">
            <figcaption class="fig__head"><span>Fig. 02</span><span>Self-play, live</span><span class="fig__eval" data-ref="eval-text">+0.00</span></figcaption>
            <div class="fig__frame demo__stage">
              <i class="tick tick--tl"></i><i class="tick tick--tr"></i><i class="tick tick--bl"></i><i class="tick tick--br"></i>
              <svg class="demo-eval" viewBox="0 0 4 96" preserveAspectRatio="none" aria-hidden="true" shape-rendering="crispEdges">
                <rect width="4" height="96" fill="#0B0B0B"/>
                <rect data-ref="eval-fill" width="4" y="48" height="48" fill="#F2F0EA"/>
                <rect data-ref="eval-band" width="4" y="45" height="3" fill="url(#demo-dither)"/>
              </svg>
              <svg class="demo-board" data-ref="board" viewBox="0 0 101 102" role="img" aria-label="The engine playing itself" shape-rendering="crispEdges"></svg>
            </div>
            <div class="fig__controls">
              <div class="segmented">
                <button data-ref="play" aria-pressed="false">Pause</button>
                <button data-ref="restart">Restart</button>
              </div>
              <div class="segmented" role="group" aria-label="Thinking time">
                <span class="segmented__label">Think</span>
                <button data-think="300" aria-pressed="false">0.3s</button>
                <button data-think="700" aria-pressed="true">0.7s</button>
                <button data-think="1500" aria-pressed="false">1.5s</button>
              </div>
            </div>
          </figure>

          <div class="demo__side">
            <div class="demo__status" data-ref="status"></div>
            <ol class="demo-log" data-ref="log"></ol>
            <dl class="legend">
              <div>
                <dt><svg viewBox="0 0 40 6" aria-hidden="true"><line x1="1" y1="3" x2="39" y2="3" stroke="#0B0B0B" stroke-width="1.5" stroke-dasharray="4 3"/></svg></dt>
                <dd>Still weighing it. Changes as the search goes deeper.</dd>
              </div>
              <div>
                <dt><svg viewBox="0 0 40 6" aria-hidden="true"><line x1="1" y1="3" x2="39" y2="3" stroke="#0B0B0B" stroke-width="3"/></svg></dt>
                <dd>Decided. Played a moment later.</dd>
              </div>
              <div>
                <dt><span class="legend__glyphs">▲ ▼</span></dt>
                <dd>Good or bad for the side moving.</dd>
              </div>
              <div>
                <dt><span class="legend__bar"></span></dt>
                <dd>Evaluation. Paper rises as white gets better.</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <footer class="lp-footer">
        <span>${spriteSvg(LOGO, { className: 'logo-mark' })} Rooke · ${new Date().getFullYear()}</span>
        <span class="lp-footer__stack">TypeScript · Three.js · Vite · GSAP</span>
        <button class="lp-footer__grid" data-ref="grid-toggle" aria-pressed="false">Grid <kbd>G</kbd></button>
      </footer>
    </main>
  </div>
`

/**
 * Shows the home page and calls `onSelect` with the mode the player picks.
 * Everything it starts (the rook's light, the engine demo and its worker, the
 * clock, the key bindings) is stopped and removed when it leaves.
 */
export function showLanding(onSelect: (mode: GameMode) => void): void {
  const page = fromHtml(MARKUP)
  document.body.appendChild(page)

  // Fig. 01: the dithered rook and its controls.
  const rook = mountDitherRook(query<HTMLCanvasElement>(page, '[data-ref="rook"]'))
  const lightReadout = query(page, '[data-ref="light"]')
  rook.onLight(({ x, y }) => (lightReadout.textContent = `Light ${signed(x)} ${signed(y)}`))
  page.querySelectorAll<HTMLButtonElement>('[data-matrix]').forEach((button) => {
    button.addEventListener('click', () => {
      rook.setMatrix(Number(button.dataset.matrix) as MatrixSize)
      page.querySelectorAll('[data-matrix]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
    })
  })

  // Fig. 02: the engine playing itself.
  const demo = new EngineDemo(query(page, '[data-ref="demo"]'))

  // The clock in the header.
  const time = query(page, '[data-ref="time"]')
  const showTime = () => (time.textContent = timeOfDay())
  showTime()
  const clockTimer = window.setInterval(showTime, 15_000)

  // The layout grid, toggled with G or the footer button.
  const gridToggle = query<HTMLButtonElement>(page, '[data-ref="grid-toggle"]')
  const toggleGrid = () => {
    page.style.setProperty('--scrollbar', `${page.offsetWidth - page.clientWidth}px`)
    const on = page.classList.toggle('show-grid')
    gridToggle.setAttribute('aria-pressed', String(on))
  }
  gridToggle.addEventListener('click', toggleGrid)

  let chosen = false
  const choose = (mode: GameMode) => {
    if (chosen) return
    chosen = true
    page.classList.add('is-leaving')
    window.setTimeout(() => {
      rook.dispose()
      demo.dispose()
      window.clearInterval(clockTimer)
      document.removeEventListener('keydown', onKey)
      page.remove()
      onSelect(mode)
    }, FADE_OUT_MS)
  }

  page.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => choose(button.dataset.mode as GameMode))
  })

  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
    const key = event.key.toLowerCase()
    if (key === 'a') choose('ai')
    else if (key === 's') choose('sandbox')
    else if (key === 'g') toggleGrid()
  }
  document.addEventListener('keydown', onKey)
}
