/**
 * Lets a window be dragged by its title bar, like on an old desktop. The window
 * moves with a transform (its layout box never changes) and is kept from
 * leaving the screen. Only on wide screens: on a phone the windows stack and stay put.
 */
export function makeDraggable(win: HTMLElement, handle: HTMLElement): void {
  const wide = window.matchMedia('(min-width: 769px)')
  let x = 0
  let y = 0

  handle.style.cursor = 'grab'
  handle.addEventListener('pointerdown', (event) => {
    if (!wide.matches || event.button !== 0) return
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    handle.style.cursor = 'grabbing'
    win.classList.add('is-dragging')

    const startX = event.clientX - x
    const startY = event.clientY - y
    const box = win.getBoundingClientRect()
    const baseLeft = box.left - x
    const baseTop = box.top - y

    const move = (e: PointerEvent) => {
      // Keep at least 40px of the window on screen, and the title bar below the menu bar.
      const minX = -baseLeft - box.width + 40
      const maxX = window.innerWidth - baseLeft - 40
      const minY = 28 - baseTop
      const maxY = window.innerHeight - baseTop - 24
      x = Math.min(maxX, Math.max(minX, e.clientX - startX))
      y = Math.min(maxY, Math.max(minY, e.clientY - startY))
      win.style.transform = `translate(${x}px, ${y}px)`
    }
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      handle.style.cursor = 'grab'
      win.classList.remove('is-dragging')
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  })

  // Clicking a window brings it to the front of the other desktop windows.
  win.addEventListener('pointerdown', () => {
    const top = Math.max(0, ...[...document.querySelectorAll<HTMLElement>('.desktop-window')].map((w) => Number(w.style.zIndex) || 0))
    win.style.zIndex = String(top + 1)
  })
}
