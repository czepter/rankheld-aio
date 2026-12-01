/** The element that carries the popover's `tabindex="-1"` (ui/popover). */
const PANEL = '[data-slot="popover-content"]';

/**
 * For `@open-auto-focus` on a `PopoverContent` that opens with nothing to tab
 * to, such as a list that is still loading.
 *
 * reka-ui's focus scope takes the positioning wrapper around the panel as its
 * container. The wrapper cannot take focus, so with no tabbable element inside
 * at that moment the focus stays on the trigger, and the portalled panel is not
 * next in the tab order. With the focus on the panel itself, Tab reaches its
 * links and Escape hands the focus back to the trigger.
 */
export function focusPopoverPanel(event: Event) {
  /* The wrapper; the panel is it or lies inside it. */
  const container = event.target as HTMLElement | null;
  if (!container) return;
  const panel = container.matches(PANEL)
    ? container
    : container.querySelector<HTMLElement>(PANEL);
  /* Without a panel reka's own focus handling stays in place. */
  if (!panel) return;

  event.preventDefault();
  panel.focus({ preventScroll: true });
}
