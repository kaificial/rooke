import { CONFIG } from '../../config'
import type { GameMode } from '../../game/mode'
import { fromHtml, query } from '../dom'
import { LOGO, spriteSvg } from '../pixelArt'
import { mountVoxelRook } from './voxelRook'

const FADE_OUT_MS = 420

// A four-point sparkle, like a star cut out of a printed poster.
const SPARKLE = `
  <svg class="sparkle" viewBox="-50 -50 100 100" aria-hidden="true">
    <path d="M0,-50 C4,-10 10,-4 50,0 C10,4 4,10 0,50 C-4,10 -10,4 -50,0 C-10,-4 -4,-10 0,-50 Z" />
  </svg>`

const MARKUP = `
  <div id="landing-page">
    <div class="halftone" aria-hidden="true"></div>

    <nav>
      <div class="nav-logo">
        ${spriteSvg(LOGO, { className: 'logo-mark', label: 'Rooke' })}
        <span class="nav-wordmark">Rooke</span>
      </div>
      <div class="nav-links">
        <a href="${CONFIG.links.github}" target="_blank" rel="noopener">GitHub</a>
        <a href="${CONFIG.links.github}#readme" target="_blank" rel="noopener">About</a>
        <a href="${CONFIG.links.portfolio}" target="_blank" rel="noopener">Portfolio</a>
      </div>
      <div class="nav-actions">
        <button data-mode="sandbox" class="btn">Sandbox</button>
        <button data-mode="ai" class="btn btn--default">Play vs AI</button>
      </div>
    </nav>

    <main class="hero-wrap">
      <div class="hero-text">
        <div class="tagline">3D chess engine &middot; see the AI think</div>
        <h1>Rooke${SPARKLE}</h1>
        <div class="actions">
          <button data-mode="ai" class="btn btn--default">Versus AI</button>
          <button data-mode="sandbox" class="btn">Sandbox Game</button>
        </div>
      </div>

      <div class="hero-visual">
        <svg data-ref="rook" id="svg-rook-canvas" viewBox="-200 -250 400 500" aria-hidden="true"></svg>
      </div>
    </main>

    <footer class="landing-footer">
      <div class="footer-built">
        <div class="footer-label">Built with</div>
        <div class="footer-techs">
          <span class="tech-badge">TypeScript</span>
          <span class="tech-badge">Three.js</span>
          <span class="tech-badge">Vite</span>
          <span class="tech-badge">GSAP</span>
        </div>
      </div>
      <p class="definition">
        <em>rooke</em><br>
        (n) a chess engine that shows its work. Every move it weighs is drawn
        on the board, the line it is calculating is traced in wireframe, and a
        running log says what it thinks of each idea.
      </p>
    </footer>
  </div>
`

/**
 * Shows the home page. When the player picks a mode it dissolves away, removes
 * itself and calls `onSelect`.
 */
export function showLanding(onSelect: (mode: GameMode) => void): void {
  const page = fromHtml(MARKUP)
  document.body.appendChild(page)
  mountVoxelRook(query(page, '[data-ref="rook"]'))

  let chosen = false
  page.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      if (chosen) return
      chosen = true
      const mode = button.dataset.mode as GameMode

      page.classList.add('is-leaving')
      window.setTimeout(() => {
        page.remove()
        onSelect(mode)
      }, FADE_OUT_MS)
    })
  })
}
