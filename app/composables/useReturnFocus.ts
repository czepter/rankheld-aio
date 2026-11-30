/**
 * Gives the focus back to whatever had it when a dialog or drawer opened. The
 * dialog primitive does this only for its own trigger element, and these
 * dialogs open from ordinary buttons.
 */
export function useReturnFocus(open: Ref<boolean>) {
  let opener: HTMLElement | null = null;

  watch(open, (isOpen) => {
    if (!import.meta.client) return;
    if (isOpen) {
      opener = document.activeElement as HTMLElement | null;
      return;
    }
    setTimeout(() => {
      if (opener?.isConnected) opener.focus();
    }, 0);
  });
}
