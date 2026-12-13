/**
 * One paid backlink table: the shown view, the requested one and the flow
 * between them. Every change of the view is priced first; a cached one runs at
 * once. Nothing loads by itself.
 */
import { computed, nextTick, reactive, ref, shallowRef } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type { PaidEstimate } from "~/composables/usePaidAction";
import {
  defaultView,
  failureOf,
  failureText,
  tableBody,
  viewChange,
} from "~/utils/backlinks-view";
import type { BacklinkTarget, BacklinkView } from "~/utils/backlinks-view";
import type { BacklinkTablePage } from "~~/shared/types/backlink-tables";
import type { BacklinkTableName } from "~~/shared/utils/backlink-table-limits";

const ROUTES: Record<BacklinkTableName, string> = {
  links: "links",
  referring_domains: "referring-domains",
  pages: "pages",
};

type Request = { target: BacklinkTarget; view: BacklinkView };

export function useBacklinkTable<Row>(options: {
  projectId: string;
  table: BacklinkTableName;
  target: () => BacklinkTarget | null;
  includeSpam: () => boolean;
  onFailure?: (code: string) => void;
}) {
  const { projectId, table } = options;
  const { t } = useI18n();
  const base = `/api/projects/${encodeURIComponent(projectId)}/research/backlinks`;

  const result = shallowRef<
    (BacklinkTablePage<Row> & { isOwnDomain?: boolean }) | null
  >(null);
  const shown = ref<BacklinkView | null>(null);
  const request = shallowRef<Request | null>(null);
  /** Page numbers bought or read for the shown view: the free export. */
  const loadedPages = ref<number[]>([]);
  /** A reopened search whose answer is gone: it can be bought again. */
  const expired = shallowRef<Request | null>(null);
  const reopening = ref(false);

  function show(next: Request, answer: BacklinkTablePage<Row>) {
    const samePages =
      shown.value &&
      JSON.stringify({ ...shown.value, page: 0 }) ===
        JSON.stringify({ ...next.view, page: 0 });
    loadedPages.value = samePages
      ? [...new Set([...loadedPages.value, next.view.page])]
      : [next.view.page];
    result.value = answer;
    shown.value = next.view;
    expired.value = null;
  }

  async function errorSentence(error: unknown) {
    const failure = await failureOf(error);
    options.onFailure?.(failure.code);
    return failureText(failure);
  }

  /* The confirm bar takes its sentence synchronously: it is worked out while
     the failing request is still in hand. */
  let sentence: string | undefined;
  async function remember(error: unknown): Promise<never> {
    const text = await errorSentence(error);
    sentence = text ? t(text.key, text.params ?? {}) : undefined;
    throw error;
  }

  const paid = usePaidAction<Request, PaidEstimate, BacklinkTablePage<Row>>({
    projectId,
    input: () => request.value!,
    estimate: (input) => {
      sentence = undefined;
      return $fetch<PaidEstimate>(`${base}/estimate`, {
        method: "POST",
        body: { kind: table, ...tableBody(input.target, input.view) },
      }).catch(remember);
    },
    run: (input, consent) => {
      sentence = undefined;
      return $fetch<BacklinkTablePage<Row>>(`${base}/${ROUTES[table]}`, {
        method: "POST",
        body: { ...tableBody(input.target, input.view), ...consent },
      }).catch(remember);
    },
    onDone: (answer) => show(request.value!, answer),
    errorText: () => sentence,
  });

  /* The shown view, or the default one before the first load. */
  const current = () =>
    shown.value ?? defaultView(table, options.includeSpam());

  /** Prices a change of the view and, when it costs nothing, runs it. */
  async function load(patch: Partial<BacklinkView> = {}) {
    const target = options.target();
    if (!target) return;
    const view: BacklinkView = {
      ...current(),
      includeSpam: options.includeSpam(),
      ...patch,
    };
    request.value = { target, view };
    /* The paid action closes on a new input; let it do so before opening. */
    await nextTick();
    await paid.open();
  }

  /** A paid search of the history, read from what is stored. Free. */
  async function reopen(view: BacklinkView) {
    const target = options.target();
    if (!target) return;
    reopening.value = true;
    try {
      const answer = await $fetch<BacklinkTablePage<Row>>(
        `${base}/tables/reopen`,
        { method: "POST", body: { table, ...tableBody(target, view) } },
      );
      loadedPages.value = [];
      show({ target, view }, answer);
    } catch (error) {
      const failure = await failureOf(error);
      options.onFailure?.(failure.code);
      expired.value = { target, view };
    } finally {
      reopening.value = false;
    }
  }

  function reset() {
    paid.cancel();
    result.value = null;
    shown.value = null;
    request.value = null;
    expired.value = null;
    loadedPages.value = [];
  }

  const change = computed(() =>
    request.value ? viewChange(shown.value, request.value.view) : "first",
  );

  return reactive({
    table,
    result,
    shown,
    request,
    change,
    paid,
    loadedPages,
    expired,
    reopening,
    current,
    load,
    reopen,
    reset,
  });
}

export type BacklinkTable<Row> = ReturnType<typeof useBacklinkTable<Row>>;
