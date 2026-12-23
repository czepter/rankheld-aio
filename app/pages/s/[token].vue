<script setup lang="ts">
import { sharePeriod, type ShareResult } from "~/utils/share-view";

import type { SharePayload } from "~~/shared/types/share";

/*
 * A shared page, open to anyone who holds the address. The token in the path is
 * the credential: it is never logged, titled or put into an error. One request,
 * `GET /api/share/:token`; no session, no link into the app.
 */
definePageMeta({ layout: false });

const route = useRoute();
const { t, locale } = useI18n();
const token = route.params.token as string;
/* The server's render passes the visitor's address on for the rate limit. */
const headers = useRequestHeaders(["x-forwarded-for"]);

/* Every refusal becomes a value: an error would carry the address, token
   included, into the page's state and into error reports. */
const { data, refresh, status } = await useAsyncData(
  `share:${token}`,
  async (): Promise<ShareResult> => {
    try {
      const payload = await $fetch<SharePayload>(
        `/api/share/${encodeURIComponent(token)}`,
        { headers },
      );
      return { state: "ok", payload };
    } catch (failure) {
      const code = (failure as { statusCode?: number }).statusCode;
      if (code === 404) return { state: "gone" };
      if (code === 429) return { state: "limited" };
      return { state: "failed", status: code ?? 500 };
    }
  },
);

const result = computed(() => data.value);
const payload = computed(() =>
  result.value?.state === "ok" ? result.value.payload : null,
);
const refusal = computed(() =>
  result.value && result.value.state !== "ok" ? result.value.state : "failed",
);

const event = useRequestEvent();
if (event && result.value?.state !== "ok") {
  const code = { gone: 404, limited: 429 } as const;
  setResponseStatus(
    event,
    result.value?.state === "failed"
      ? result.value.status
      : code[result.value?.state ?? "gone"],
  );
}

const title = computed(() => {
  const shown = payload.value;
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
  <NuxtLayout
    name="share"
    :domain="payload?.projectDomain"
    :period="
      payload ? sharePeriod(payload.from, payload.to, locale) : undefined
    "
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
      v-else-if="payload"
      :data="payload.data"
      :from="payload.from"
      :to="payload.to"
      :updated-at="payload.updatedAt"
    />
    <div
      v-else
      class="mx-auto max-w-[520px] px-2 py-24 text-center sm:py-36"
      role="status"
    >
      <h1 class="mb-3 font-serif text-[28px] leading-tight font-normal text-fg">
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
  </NuxtLayout>
</template>
