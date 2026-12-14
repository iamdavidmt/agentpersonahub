import { watch, nextTick, type Ref } from 'vue'

/**
 * Wires a `v-if`-rendered native `<dialog>` to a boolean ref so it behaves
 * like a modal: `showModal()` (dimmed backdrop, page inert behind it) when
 * opened, first field focused, and focus restored to the element that had
 * it before (usually the trigger button) when closed. Esc/`cancel` and
 * backdrop clicks are handled by the caller in the template.
 *
 * `shouldRestore` can suppress focus restoration when another dialog is
 * opening instead (switching panels), so focus lands in the new dialog.
 */
export function useModalDialog(
  dialogRef: Ref<HTMLDialogElement | null>,
  isOpen: Ref<boolean>,
  shouldRestore: () => boolean = () => true,
): void {
  let previouslyFocused: HTMLElement | null = null

  watch(isOpen, async (open) => {
    await nextTick()
    const el = dialogRef.value
    if (open) {
      if (!el) return
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (!el.open) {
        try {
          el.showModal()
        } catch {
          // Environments without dialog support (e.g. jsdom): fall back to
          // the `open` attribute so the content still renders.
          el.setAttribute('open', '')
        }
      }
      el.querySelector<HTMLElement>('input, textarea, select')?.focus()
    } else {
      if (shouldRestore()) previouslyFocused?.focus()
      previouslyFocused = null
    }
  }, { flush: 'post' })
}
