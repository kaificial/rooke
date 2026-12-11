import { CONFIG } from '../../config'
import type { GameMode } from '../../game/mode'
import { fromHtml, query } from '../dom'
import { LOGO, MARKS, spriteSvg } from '../pixelArt'
import { mountDitherRook } from './ditherRook'
import type { DitherKind } from './ditherRook'
import { BOARD_VIEWBOX, EngineDemo } from './engineDemo'

const FADE_OUT_MS = 420

const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}`
const timeOfDay = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const MARKUP = `
  <div id="landing-page">
    <header class="lp-header">
      <a class="lp-brand" href="#lp-top" aria-label="Rooke, back to top">
        ${spriteSvg(LOGO, { className: 'logo-mark' })}
        <span class="lp-brand__name">Rooke</span>
      </a>
      <nav class="lp-nav" aria-label="Site">
        <a class="px-hover" href="#lp-engine">Engine</a>
        <a class="px-hover" href="${CONFIG.links.github}#readme" target="_blank" rel="noopener">Read me ↗</a>
        <a class="px-hover" href="${CONFIG.links.github}" target="_blank" rel="noopener">GitHub ↗</a>
        <a class="px-hover" href="${CONFIG.links.portfolio}" target="_blank" rel="noopener">Portfolio ↗</a>
      </nav>
      <div class="lp-header__time" data-ref="time"></div>
    </header>

    <main>
      <section class="lp-hero" id="lp-top">
        <div class="lp-hero__copy">
          <p class="eyebrow"><span>3D chess engine</span><span>v2</span></p>
          <h1>Rooke</h1>
          <p class="lede">
            A 3D chess game where you can watch the engine think. Play against it, play a
            friend, or watch it take on Stockfish.
          </p>

          <div class="modes" role="group" aria-label="Choose a mode">
            <button class="px-hover mode" data-mode="ai">
              <span class="mode__index">01</span>
              <span class="mode__title">Versus AI</span>
              <span class="mode__desc">You play white. The engine thinks out loud.</span>
              ${spriteSvg(MARKS.n, { className: 'mode__art' })}
              <kbd class="mode__key">A</kbd>
            </button>
            <button class="px-hover mode" data-mode="sandbox">
              <span class="mode__index">02</span>
              <span class="mode__title">Sandbox</span>
              <span class="mode__desc">Move both sides yourself. No engine.</span>
              ${spriteSvg(MARKS.p, { className: 'mode__art' })}
              <kbd class="mode__key">S</kbd>
            </button>
            <button class="px-hover mode mode--wide" data-mode="stockfish">
              <span class="mode__index">03</span>
              <span class="mode__title">Rooke vs Stockfish</span>
              <span class="mode__desc">Sit back and watch. Both engines think out loud; pick Stockfish's strength.</span>
              ${spriteSvg(MARKS.k, { className: 'mode__art' })}
              <kbd class="mode__key">W</kbd>
            </button>
          </div>
          <p class="hint">Press <kbd>A</kbd>, <kbd>S</kbd> or <kbd>W</kbd> to start</p>
        </div>

        <figure class="fig fig--rook">
          <figcaption class="fig__head"><span>Fig. 01</span><span>Rook</span></figcaption>
          <div class="fig__frame">
            <i class="tick tick--tl"></i><i class="tick tick--tr"></i><i class="tick tick--bl"></i><i class="tick tick--br"></i>
            <canvas data-ref="rook" role="img" aria-label="A rook drawn in dithered pixels, lit from where your pointer is"></canvas>
            <span class="fig__readout" data-ref="light" aria-hidden="true"></span>
          </div>
          <div class="fig__controls">
            <div class="segmented" role="group" aria-label="Dither">
              <button class="px-hover" data-dither="atkinson" aria-pressed="true">Atkinson</button>
              <button class="px-hover" data-dither="floyd" aria-pressed="false">Floyd–Steinberg</button>
              <button class="px-hover" data-dither="bayer" aria-pressed="false">Bayer 4×4</button>
            </div>
            <span class="fig__note">Move the pointer to light it</span>
          </div>
        </figure>
      </section>

      <section class="lp-engine" id="lp-engine" aria-labelledby="lp-engine-title">
        <div class="section-head">
          <p class="section-head__index"><span>02</span><span>Engine</span></p>
          <h2 id="lp-engine-title">Watch it think</h2>
          <p class="section-head__lede">The real engine, running in a worker in your browser, playing itself. Same search, same narration as the game.</p>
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
              <svg class="demo-board" data-ref="board" viewBox="${BOARD_VIEWBOX}" role="img" aria-label="The engine playing itself" shape-rendering="crispEdges"></svg>
            </div>
            <div class="demo-history">
              <span class="demo-history__label">Eval by move</span>
              <canvas data-ref="history" aria-hidden="true"></canvas>
              <span class="demo-history__axis"><span>White</span><span>Black</span></span>
            </div>
            <div class="fig__controls">
              <div class="segmented">
                <button class="px-hover" data-ref="play" aria-pressed="false">Pause</button>
                <button class="px-hover" data-ref="restart">Restart</button>
              </div>
              <div class="segmented" role="group" aria-label="Thinking time">
                <span class="segmented__label">Think</span>
                <button class="px-hover" data-think="300" aria-pressed="false">0.3s</button>
                <button class="px-hover" data-think="700" aria-pressed="true">0.7s</button>
                <button class="px-hover" data-think="1500" aria-pressed="false">1.5s</button>
              </div>
            </div>
          </figure>

          <div class="demo__side">
            <div class="demo__status" data-ref="status"></div>
            <dl class="demo-stats">
              <div class="demo-stats__depth"><dt>Depth</dt><dd><span data-stat="depth"></span><span class="meter" data-ref="meter" aria-hidden="true"></span></dd></div>
              <div><dt>Nodes</dt><dd data-stat="nodes"></dd></div>
              <div><dt>Speed</dt><dd data-stat="speed"></dd></div>
              <div><dt>Time</dt><dd data-stat="time"></dd></div>
              <div class="demo-stats__line"><dt>Line</dt><dd data-stat="line"></dd></div>
            </dl>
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
                <dt><span class="legend__heat"></span></dt>
                <dd>Squares it keeps looking at. Denser hatching, more often.</dd>
              </div>
              <div>
                <dt><span class="legend__line"><i>2</i><i>3</i></span></dt>
                <dd>The line it expects next, move by move.</dd>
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
  page.querySelectorAll<HTMLButtonElement>('[data-dither]').forEach((button) => {
    button.addEventListener('click', () => {
      rook.setDither(button.dataset.dither as DitherKind)
      page.querySelectorAll('[data-dither]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
    })
  })

  // Fig. 02: the engine playing itself.
  const demo = new EngineDemo(query(page, '[data-ref="demo"]'))

  // The clock in the header.
  const time = query(page, '[data-ref="time"]')
  const showTime = () => (time.textContent = timeOfDay())
  showTime()
  const clockTimer = window.setInterval(showTime, 15_000)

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
    else if (key === 'w') choose('stockfish')
  }
  document.addEventListener('keydown', onKey)
}
