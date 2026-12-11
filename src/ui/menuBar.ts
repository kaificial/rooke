import { fromHtml, query } from './dom'
import { LOGO, spriteSvg } from './pixelArt'

export interface MenuItem {
  id: string
  label: string
  /** Checkable items show a tick when on, and are announced as checkboxes. */
  checked?: boolean
  disabled?: boolean
  action(): void
}

export interface Menu {
  label: string
  items: MenuItem[]
}

interface RenderedMenu {
  title: HTMLButtonElement
  list: HTMLElement
  items: HTMLButtonElement[]
}

/**
 * The strip across the top of the screen, in the old desktop style: the
 * logo, a few pull-down menus on the left, and a slot on the right for status
 * (the clocks in a game, the time of day on the home page).
 *
 * Menus open on click, and while one is open, hovering another title switches
 * to it. The keyboard works too: Enter or ↓ opens, ↑ ↓ move, ← → switch
 * menus, Escape closes and puts focus back on the title.
 */
export class MenuBar {
  readonly element: HTMLElement
  /** Where the clocks go. */
  readonly statusSlot: HTMLElement
  private readonly menus: RenderedMenu[] = []
  private readonly itemsById = new Map<string, { button: HTMLButtonElement; spec: MenuItem }>()
  private open: RenderedMenu | null = null
  private readonly onOutsidePointer = (event: PointerEvent) => {
    if (this.open && !this.element.contains(event.target as Node)) this.close()
  }

  constructor(menus: Menu[]) {
    this.element = fromHtml(`
      <header class="menu-bar">
        <div class="menu-bar__logo">${spriteSvg(LOGO, { className: 'logo-mark', label: 'Rooke' })}</div>
        <nav class="menu-bar__menus" aria-label="Menus"></nav>
        <div class="menu-bar__status" data-ref="status"></div>
      </header>
    `)
    this.statusSlot = query(this.element, '[data-ref="status"]')
    const nav = query(this.element, '.menu-bar__menus')
    menus.forEach((menu, index) => nav.appendChild(this.renderMenu(menu, index)))

    document.addEventListener('pointerdown', this.onOutsidePointer)
  }

  mount(parent: HTMLElement = document.body): void {
    parent.appendChild(this.element)
  }

  /** Takes the bar off the page and stops listening for clicks elsewhere. */
  destroy(): void {
    document.removeEventListener('pointerdown', this.onOutsidePointer)
    this.element.remove()
  }

  /** Changes an item's label, tick or availability after the fact. */
  updateItem(id: string, changes: Partial<Pick<MenuItem, 'label' | 'checked' | 'disabled'>>): void {
    const entry = this.itemsById.get(id)
    if (!entry) return
    Object.assign(entry.spec, changes)
    this.paintItem(entry.button, entry.spec)
  }

  private renderMenu(menu: Menu, index: number): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'menu'

    const title = document.createElement('button')
    title.type = 'button'
    title.className = 'menu__title'
    title.textContent = menu.label
    title.setAttribute('aria-haspopup', 'menu')
    title.setAttribute('aria-expanded', 'false')

    const list = document.createElement('div')
    list.className = 'menu__list window'
    list.setAttribute('role', 'menu')
    list.setAttribute('aria-label', menu.label)
    list.hidden = true

    const rendered: RenderedMenu = { title, list, items: [] }

    for (const spec of menu.items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'menu__item'
      button.addEventListener('click', () => {
        if (spec.disabled) return
        this.close()
        spec.action()
      })
      this.paintItem(button, spec)
      list.appendChild(button)
      rendered.items.push(button)
      this.itemsById.set(spec.id, { button, spec })
    }

    title.addEventListener('click', () => (this.open === rendered ? this.close() : this.show(rendered)))
    title.addEventListener('pointerenter', () => {
      if (this.open && this.open !== rendered) this.show(rendered)
    })
    title.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        this.show(rendered, true)
      }
    })
    list.addEventListener('keydown', (event) => this.onMenuKey(event, rendered))

    this.menus[index] = rendered
    wrapper.append(title, list)
    return wrapper
  }

  private paintItem(button: HTMLButtonElement, spec: MenuItem): void {
    const checkable = spec.checked !== undefined
    button.setAttribute('role', checkable ? 'menuitemcheckbox' : 'menuitem')
    if (checkable) button.setAttribute('aria-checked', String(spec.checked))
    button.setAttribute('aria-disabled', String(Boolean(spec.disabled)))
    button.textContent = `${spec.checked ? '✓' : ' '} ${spec.label}`
  }

  private show(menu: RenderedMenu, focusFirst = false): void {
    if (this.open && this.open !== menu) this.hide(this.open)
    this.open = menu
    menu.list.hidden = false
    menu.title.setAttribute('aria-expanded', 'true')
    menu.title.classList.add('is-open')
    if (focusFirst) this.focusItem(menu, 0)
  }

  private hide(menu: RenderedMenu): void {
    menu.list.hidden = true
    menu.title.setAttribute('aria-expanded', 'false')
    menu.title.classList.remove('is-open')
  }

  private close(returnFocus = false): void {
    if (!this.open) return
    const menu = this.open
    this.hide(menu)
    this.open = null
    if (returnFocus) menu.title.focus()
  }

  private focusItem(menu: RenderedMenu, index: number): void {
    const count = menu.items.length
    menu.items[((index % count) + count) % count]?.focus()
  }

  private onMenuKey(event: KeyboardEvent, menu: RenderedMenu): void {
    const current = menu.items.indexOf(document.activeElement as HTMLButtonElement)
    const menuIndex = this.menus.indexOf(menu)
    switch (event.key) {
      case 'ArrowDown':
        this.focusItem(menu, current + 1)
        break
      case 'ArrowUp':
        this.focusItem(menu, current - 1)
        break
      case 'ArrowRight':
      case 'ArrowLeft': {
        const step = event.key === 'ArrowRight' ? 1 : -1
        const next = this.menus[(menuIndex + step + this.menus.length) % this.menus.length]
        this.show(next, true)
        break
      }
      case 'Escape':
        this.close(true)
        break
      case 'Tab':
        this.close()
        return // let focus move on naturally
      default:
        return
    }
    event.preventDefault()
  }
}
