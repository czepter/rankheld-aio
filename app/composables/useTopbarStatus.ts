/**
 * What the pill in the top bar says on a page that has something of its own to
 * report, such as a running audit. It is gone when the page is left.
 */
export type TopbarStatus = { text: string; tone: "green" | "amber" };

export const useTopbarStatus = () =>
  useState<TopbarStatus | null>("topbar-status", () => null);

export function showInTopbar(source: () => TopbarStatus | null) {
  const status = useTopbarStatus();
  let stop: (() => void) | null = null;
  onMounted(() => {
    stop = watchEffect(() => {
      status.value = source();
    });
  });
  onBeforeUnmount(() => {
    stop?.();
    status.value = null;
  });
}
