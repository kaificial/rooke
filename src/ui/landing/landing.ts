import { CONFIG } from '../../config'
import type { GameMode } from '../../game/mode'
import { showAlert } from '../alert'
import { fromHtml, query } from '../dom'
import { makeDraggable } from '../draggable'
import { MenuBar } from '../menuBar'
import { LOGO, PIECES, spriteSvg } from '../pixelArt'
import type { Sprite } from '../pixelArt'
import { mountVoxelRook } from './voxelRook'

const FADE_OUT_MS = 420

/** A page with a folded corner: the icon for links that open a document. */
const DOCUMENT: Sprite = [
  '########....',
  '#......##...',
  '#......#.#..',
  '#......####.',
  '#.........#.',
  '#.#####...#.',
  '#.........#.',
  '#.######..#.',
  '#.........#.',
  '#.####....#.',
  '#.........#.',
  '###########.',
]

// A four-point sparkle, like a star cut out of a printed poster.
const SPARKLE = `
  <svg class="sparkle" viewBox="-50 -50 100 100" aria-hidden="true">
    <path d="M0,-50 C4,-10 10,-4 50,0 C10,4 4,10 0,50 C-4,10 -10,4 -50,0 C-10,-4 -4,-10 0,-50 Z" />
  </svg>`

const icon = (sprite: Sprite, label: string, attrs: string) => `
  <button type="button" class="desktop-icon" ${attrs}>
    ${spriteSvg(sprite, { className: 'desktop-icon__art' })}
    <span class="desktop-icon__label">${label}</span>
  </button>`

const MARKUP = `
  <div id="landing-page" class="desktop">
    <main class="desktop__windows">
      <section class="window desktop-window welcome" aria-labelledby="welcome-title">
        <div class="window__title"><span>Welcome to Rooke</span></div>
        <div class="window__body welcome__body">
          <div class="tagline">3D chess engine &middot; see the AI think</div>
          <h1 id="welcome-title">Rooke${SPARKLE}</h1>
          <p class="definition">
            <em>rooke</em> (n) a chess engine that shows its work. Every move it
            weighs is drawn on the board, the line it is calculating is traced
            in wireframe, and a running log says what it thinks of each idea.
          </p>
          <div class="actions">
            <button data-mode="ai" class="btn btn--default">Versus AI</button>
            <button data-mode="sandbox" class="btn">Sandbox Game</button>
          </div>
        </div>
      </section>

      <section class="window desktop-window rook-window" aria-label="Rook">
        <div class="window__title"><span>Rook.3d</span></div>
        <div class="rook-window__body">
          <svg data-ref="rook" id="svg-rook-canvas" viewBox="-200 -250 400 500" aria-hidden="true"></svg>
        </div>
        <div class="window__status">Hover the cubes</div>
      </section>

      <section class="window desktop-window built-window" aria-label="Built with">
        <div class="window__title"><span>Built with</span></div>
        <div class="built-window__body">
          <span class="tech-badge">TypeScript</span>
          <span class="tech-badge">Three.js</span>
          <span class="tech-badge">Vite</span>
          <span class="tech-badge">GSAP</span>
        </div>
      </section>
    </main>

    <nav class="desktop-icons" aria-label="Shortcuts">
      ${icon(PIECES.n, 'Versus AI', 'data-mode="ai"')}
      ${icon(PIECES.p, 'Sandbox', 'data-mode="sandbox"')}
      ${icon(DOCUMENT, 'Read Me', `data-href="${CONFIG.links.github}#readme"`)}
      ${icon(DOCUMENT, 'GitHub', `data-href="${CONFIG.links.github}"`)}
      ${icon(DOCUMENT, 'Portfolio', `data-href="${CONFIG.links.portfolio}"`)}
    </nav>
  </div>
`

function showAbout(): void {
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
}

const openLink = (href: string) => window.open(href, '_blank', 'noopener')

/** The time of day for the menu bar, e.g. "4:07 PM". */
const timeOfDay = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * Shows the home page: an old-style desktop with a menu bar, a welcome window,
 * the voxel rook in a window of its own, and shortcut icons. When the player
 * picks a mode it fades away, removes itself and calls `onSelect`.
 */
export function showLanding(onSelect: (mode: GameMode) => void): void {
  const page = fromHtml(MARKUP)

  let chosen = false
  const choose = (mode: GameMode) => {
    if (chosen) return
    chosen = true
    page.classList.add('is-leaving')
    window.setTimeout(() => {
      window.clearInterval(clockTimer)
      menuBar.destroy()
      page.remove()
      onSelect(mode)
    }, FADE_OUT_MS)
  }

  const menuBar = new MenuBar([
    { label: 'Rooke', items: [{ id: 'about', label: 'About Rooke…', action: showAbout }] },
    {
      label: 'Game',
      items: [
        { id: 'ai', label: 'Versus AI', action: () => choose('ai') },
        { id: 'sandbox', label: 'Sandbox', action: () => choose('sandbox') },
      ],
    },
    {
      label: 'Links',
      items: [
        { id: 'readme', label: 'Read Me', action: () => openLink(`${CONFIG.links.github}#readme`) },
        { id: 'github', label: 'GitHub', action: () => openLink(CONFIG.links.github) },
        { id: 'portfolio', label: 'Portfolio', action: () => openLink(CONFIG.links.portfolio) },
      ],
    },
  ])
  const clock = document.createElement('div')
  clock.className = 'menu-bar__time'
  clock.textContent = timeOfDay()
  menuBar.statusSlot.appendChild(clock)
  const clockTimer = window.setInterval(() => (clock.textContent = timeOfDay()), 15_000)

  menuBar.mount(page)
  document.body.appendChild(page)
  mountVoxelRook(query(page, '[data-ref="rook"]'))

  page.querySelectorAll<HTMLElement>('.desktop-window').forEach((win) => {
    makeDraggable(win, query(win, '.window__title'))
  })

  page.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => choose(button.dataset.mode as GameMode))
  })
  page.querySelectorAll<HTMLButtonElement>('[data-href]').forEach((button) => {
    button.addEventListener('click', () => openLink(button.dataset.href!))
  })
}
