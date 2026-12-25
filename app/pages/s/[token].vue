<script setup lang="ts">
import { sharePeriod, type ShareResult } from "~/utils/share-view";

import {
  SHARE_AREAS,
  type ShareArea,
  type SharePayload,
} from "~~/shared/types/share";

type ProjectPayload = Extract<SharePayload, { view: "project" }>;

/*
 * A shared page, open to anyone who holds the address. The token in the path is
 * the credential: it is never logged, titled or put into an error. One request
 * per shown area, `GET /api/share/:token`; no session, no link into the app.
 */
definePageMeta({ layout: false });

const route = useRoute();
const { t, locale } = useI18n();
const token = route.params.token as string;
/* The server's render passes the visitor's address on for the rate limit:
   X-Forwarded-For holds only the address resolved for this page request. */
const headers = useRequestHeaders(["x-forwarded-for"]);

const knownArea = (value: unknown) =>
  SHARE_AREAS.find((known) => known === value);
/* Only a known area is passed on; the server picks one for the rest. */
const area = computed(() => knownArea(route.query.area));

/* A failed area of a valid project link names the link's areas. */
function shellOf(failure: unknown) {
  const data = (failure as { data?: { data?: Record<string, unknown> } }).data
    ?.data;
  if (!data || !Array.isArray(data.areas)) return undefined;
  const areas = SHARE_AREAS.filter((known) =>
    (data.areas as unknown[]).includes(known),
  );
  return areas.length > 0
    ? { areas, projectDomain: String(data.projectDomain) }
    : undefined;
}

/* Every refusal becomes a value: an error would carry the address, token
   included, into the page's state and into error reports. */
const { data, refresh, status } = await useAsyncData(
  () => `share:${token}:${area.value ?? ""}`,
  async (): Promise<ShareResult> => {
    const asked = area.value;
    try {
      const payload = await $fetch<SharePayload>(
        `/api/share/${encodeURIComponent(token)}`,
        { headers, query: asked ? { area: asked } : undefined },
      );
      return { state: "ok", payload };
    } catch (failure) {
      const code = (failure as { statusCode?: number }).statusCode;
      if (code === 404) return { state: "gone" };
      return {
        state: code === 429 ? "limited" : "failed",
        status: code ?? 500,
        asked,
        shell: shellOf(failure),
      };
    }
  },
);

/* What a project link has answered so far. It outlives a failing area: the
   tabs stay, and an area already loaded needs no new answer. */
const shell = shallowRef<{
  areas: ShareArea[];
  projectDomain: string;
  from?: string;
  to?: string;
} | null>(null);
const loaded = shallowRef<Partial<Record<ShareArea, ProjectPayload>>>({});
const lastLoaded = shallowRef<ProjectPayload | null>(null);

watch(
  data,
  (result) => {
    if (!result) return;
    if (result.state === "gone") {
      shell.value = null;
      loaded.value = {};
      lastLoaded.value = null;
    } else if (result.state !== "ok") {
      shell.value ??= result.shell ?? null;
    } else if (result.payload.view === "project") {
      const { data: project, projectDomain, from, to } = result.payload;
      shell.value = { areas: project.areas, projectDomain, from, to };
      loaded.value = { ...loaded.value, [project.area]: result.payload };
      lastLoaded.value = result.payload;
    }
  },
  { immediate: true },
);

const pending = computed(() => status.value === "pending" || !data.value);
/* The tab that is marked: the requested one, at once. */
const current = computed(() => {
  const areas = shell.value?.areas;
  return areas && (areas.find((known) => known === area.value) ?? areas[0]);
});

const payload = computed<SharePayload | null>(() => {
  const result = data.value;
  if (result?.state === "gone") return null;
  if (!current.value) {
    return result?.state === "ok" ? result.payload : null;
  }
  const own = loaded.value[current.value];
  if (own) return own;
  /* This area failed: say so, also while it is tried again. */
  if (result && result.state !== "ok" && result.asked === area.value) {
    return null;
  }
  return pending.value ? lastLoaded.value : null;
});
const busy = computed(() => !!shell.value && pending.value);
/* Another tab's content still stands where the requested one will be. */
const stale = computed(
  () =>
    busy.value &&
    payload.value?.view === "project" &&
    payload.value.data.area !== current.value,
);
const refusal = computed(() =>
  data.value && data.value.state !== "ok" ? data.value.state : "failed",
);

const event = useRequestEvent();
if (event && data.value && data.value.state !== "ok") {
  setResponseStatus(
    event,
    data.value.state === "gone" ? 404 : data.value.status,
  );
}

const tabs = computed(() =>
  shell.value?.areas.map((key) => ({
    key,
    label: t(`sharePage.area.${key}`),
    current: key === current.value,
  })),
);
const domain = computed(
  () => payload.value?.projectDomain ?? shell.value?.projectDomain,
);
const period = computed(() => {
  const { from, to } = payload.value ?? shell.value ?? {};
  return from && to ? sharePeriod(from, to, locale.value) : undefined;
});

const title = computed(() => {
  const shown = payload.value;
  if (current.value) {
    return `${t(`sharePage.area.${current.value}`)} · ${domain.value}`;
  }
  if (!shown) return t(`sharePage.${refusal.value}Title`);
  const target =
    shown.view === "serp_keyword"
      ? shown.data.keyword
      : shown.view === "serp_group"
        ? shown.data.name
        : t("sharePage.overviewTitle");
  return `${target} · ${shown.projectDomain}`;
});
useHead({ title });
useSeoMeta({ robots: "noindex, nofollow" });
</script>

<template>
  <NuxtLayout name="share" :domain="domain" :period="period" :tabs="tabs">
    <div
      :aria-busy="busy || undefined"
      :class="{ 'opacity-50 transition-opacity': stale }"
    >
      <ShareKeywordView
        v-if="payload?.view === 'serp_keyword'"
        :data="payload.data"
        :from="payload.from"
        :to="payload.to"
      />
      <ShareGroupView
        v-else-if="payload?.view === 'serp_group'"
        :data="payload.data"
        :updated-at="payload.updatedAt"
      />
      <ShareOverviewView
        v-else-if="payload?.view === 'serp_overview'"
        :data="payload.data"
        :from="payload.from"
        :to="payload.to"
        :updated-at="payload.updatedAt"
      />
      <template v-else-if="payload?.view === 'project'">
        <ShareSearchPerformanceView
          v-if="payload.data.area === 'search_performance'"
          :data="payload.data.search"
          :from="payload.from"
          :to="payload.to"
          :period-days="payload.periodDays"
        />
        <ShareOverviewView
          v-else-if="payload.data.area === 'serp_tracking'"
          :data="payload.data.serp"
          :from="payload.from"
          :to="payload.to"
          :updated-at="payload.updatedAt"
        />
        <ShareOnpageView
          v-else
          :data="payload.data.onpage"
          :from="payload.from"
          :to="payload.to"
          :updated-at="payload.updatedAt"
        />
      </template>
      <div
        v-else-if="!payload"
        class="mx-auto max-w-[520px] px-2 py-24 text-center sm:py-36"
        role="status"
      >
        <h1
          class="mb-3 font-serif text-[28px] leading-tight font-normal text-fg"
        >
          {{ t(`sharePage.${refusal}Title`) }}
        </h1>
        <p class="text-[15px] text-fg-2">{{ t(`sharePage.${refusal}Text`) }}</p>
        <Button
          v-if="refusal !== 'gone'"
          class="mt-6 h-11"
          :loading="status === 'pending'"
          @click="refresh()"
        >
          {{ t("sharePage.retry") }}
        </Button>
      </div>
    </div>
  </NuxtLayout>
</template>
