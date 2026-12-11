import { fromHtml, query } from './dom'
import { NOTICE, spriteSvg } from './pixelArt'
import type { Sprite } from './pixelArt'

export interface AlertButton<T> {
  label: string
  value: T
  /** The default button gets the double ring and answers Enter. */
  isDefault?: boolean
  /** Optional sprite drawn before the label. */
  icon?: Sprite
}

export interface AlertOptions<T> {
  title?: string
  message: string
  icon?: Sprite
  buttons: AlertButton<T>[]
  /** Value returned when the alert is dismissed with Escape. Leave out to make Escape do nothing. */
  cancelValue?: T
}

/**
 * A modal dialog in the old desktop style: icon, message, a row of buttons.
 * Resolves with the value of the button that was pressed. Focus moves into the
 * dialog, stays there, and goes back to where it was when it closes.
 */
export function showAlert<T>(options: AlertOptions<T>): Promise<T> {
  const titleId = `alert-${Math.random().toString(36).slice(2)}`
  const backdrop = fromHtml(`
    <div class="alert-backdrop">
      <div class="window alert" role="alertdialog" aria-modal="true" aria-labelledby="${titleId}">
        ${options.title ? `<div class="window__title"><span>${options.title}</span></div>` : ''}
        <div class="alert__body">
          ${spriteSvg(options.icon ?? NOTICE, { className: 'alert__icon' })}
          <div class="alert__message" id="${titleId}"></div>
        </div>
        <div class="alert__actions" data-ref="actions"></div>
      </div>
    </div>
  `)
  query(backdrop, '.alert__message').textContent = options.message
  const actions = query(backdrop, '[data-ref="actions"]')
  const previousFocus = document.activeElement as HTMLElement | null

  return new Promise<T>((resolve) => {
    const close = (value: T) => {
      document.removeEventListener('keydown', onKey, true)
      backdrop.remove()
      previousFocus?.focus?.()
      resolve(value)
    }

    const buttons = options.buttons.map((spec) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = spec.isDefault ? 'btn btn--default' : 'btn'
      button.innerHTML = spec.icon ? `${spriteSvg(spec.icon, { className: 'btn__icon' })}` : ''
      button.append(document.createTextNode(spec.label))
      button.addEventListener('click', () => close(spec.value))
      actions.appendChild(button)
      return button
    })

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && options.cancelValue !== undefined) {
        event.preventDefault()
        close(options.cancelValue)
      } else if (event.key === 'Tab') {
        // Keep focus inside the dialog.
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
        event.preventDefault()
        buttons[next].focus()
      }
    }
    document.addEventListener('keydown', onKey, true)

    document.body.appendChild(backdrop)
    const initial = buttons[options.buttons.findIndex((b) => b.isDefault)] ?? buttons[0]
    initial?.focus()
  })
}
