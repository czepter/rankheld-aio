import type { MaybeRefOrGetter, Ref } from "vue";
import type { ShownProjectCostForecast } from "~~/shared/utils/serp-cost-estimate";

/** Quiet period after the last input change before the estimate is requested. */
export const SERP_COST_ESTIMATE_DEBOUNCE_MS = 300;

/**
 * Live cost estimate for an in-progress action. Re-requests the estimate
 * (debounced) whenever `body` changes; only the newest request may set the
 * result, so a slow earlier response never overwrites a later one. A `null`
 * body clears the estimate. A failed request sets `failed` and never throws:
 * an estimate is advisory and must not block the action it describes.
 */
export function useSerpCostEstimate<T>(
  projectId: string,
  body: MaybeRefOrGetter<Record<string, unknown> | null>,
) {
  const estimate = ref<T | null>(null) as Ref<T | null>;
  const failed = ref(false);
  const pending = ref(false);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest = 0;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  async function request(payload: Record<string, unknown>, ticket: number) {
    try {
      const result = await $fetch<T>(
        `/api/projects/${encodeURIComponent(projectId)}/serp-cost-estimate`,
        { method: "POST", body: payload },
      );
      if (ticket !== latest) return;
      estimate.value = result;
      failed.value = false;
    } catch {
      if (ticket !== latest) return;
      estimate.value = null;
      failed.value = true;
    } finally {
      if (ticket === latest) pending.value = false;
    }
  }

  watch(
    () => toValue(body),
    (payload) => {
      clearTimer();
      latest += 1;
      const ticket = latest;
      if (payload === null) {
        estimate.value = null;
        failed.value = false;
        pending.value = false;
        return;
      }
      pending.value = true;
      timer = setTimeout(() => {
        timer = null;
        void request(payload, ticket);
      }, SERP_COST_ESTIMATE_DEBOUNCE_MS);
    },
    { deep: true, immediate: import.meta.client },
  );

  onScopeDispose(() => {
    clearTimer();
    latest += 1;
  });

  return { estimate, failed, pending };
}

/** Cache key shared by the forecast and the code that refreshes it. */
export function serpCostForecastKey(projectId: string) {
  return `serp-cost-forecast:${projectId}`;
}

/**
 * Monthly forecast for the project. Client-only and lazy: it never blocks the
 * page and a failure simply leaves the forecast out.
 */
export function useSerpCostForecast(projectId: string) {
  return useAsyncData(
    serpCostForecastKey(projectId),
    () =>
      $fetch<ShownProjectCostForecast>(
        `/api/projects/${encodeURIComponent(projectId)}/serp-cost-estimate`,
      ),
    { server: false, lazy: true, default: () => null },
  );
}
