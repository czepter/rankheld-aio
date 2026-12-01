/* A button that swaps itself for "really?" and back. Both swaps remove the
   focused element, which would drop the keyboard to the top of the page. */

type Focusable = { focus: () => void };
/** A plain element, or a component whose root is one. */
type FocusRef = Focusable | { $el: Focusable } | null;

const focusElement = (target: FocusRef) => {
  if (target) ("$el" in target ? target.$el : target).focus();
};

/**
 * `busy` is true while the confirmed action runs; the step stays open then.
 * Bind `trigger` to the opening button and `cancelButton` to Cancel.
 */
export function useConfirmStep(busy: () => boolean) {
  const confirming = ref(false);
  const trigger = ref<FocusRef>(null);
  const cancelButton = ref<FocusRef>(null);

  /* The button asked for is rendered, or enabled again, with the next tick. */
  const focus = async (target: { value: FocusRef }) => {
    await nextTick();
    focusElement(target.value);
  };

  const ask = () => {
    confirming.value = true;
    return focus(cancelButton);
  };

  /** Cancel and Escape. */
  const cancel = async () => {
    if (busy() || !confirming.value) return false;
    confirming.value = false;
    await focus(trigger);
    return true;
  };

  /** After a failure: the buttons were disabled and lost the focus. */
  const keepFocus = () => focus(cancelButton);

  return { confirming, trigger, cancelButton, ask, cancel, keepFocus };
}
