/*
 * The rule editor's drawer on the group pages. The editor opens with whatever
 * the page has loaded, so after a save the drawer stays up until the page has
 * reloaded the group. Closed or reopened earlier, it would show the old rules,
 * and saving those would write them back.
 */
export function useRuleDrawer(options: {
  /** Reloads what the editor opens with; it settles when that fails, too. */
  reload: () => Promise<unknown>;
  /** The message for a failed save. */
  errorText: (error: unknown) => string;
}) {
  const shown = ref(false);
  const submitting = ref(false);
  const formError = ref<string | null>(null);

  /* Escape, the X, a click outside and "Abbrechen" all write here. */
  const drawerOpen = computed({
    get: () => shown.value,
    set: (open: boolean) => {
      if (open || !submitting.value) shown.value = open;
    },
  });

  const openDrawer = () => {
    formError.value = null;
    drawerOpen.value = true;
  };

  async function saveRules(write: () => Promise<unknown>) {
    if (submitting.value) return;
    submitting.value = true;
    formError.value = null;
    try {
      await write();
      await options.reload();
      shown.value = false;
    } catch (error) {
      formError.value = options.errorText(error);
    } finally {
      submitting.value = false;
    }
  }

  return { drawerOpen, submitting, formError, openDrawer, saveRules };
}
