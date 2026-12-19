<script setup lang="ts">
import type { BingUrlLinksResponse } from "~~/shared/types/bing";

/*
 * The pages that link to one of the project's pages, as Bing lists them. Asked
 * when the row opens, because every answer is a call to Bing; more links load
 * page by page.
 */
const props = defineProps<{ projectId: string; url: string }>();

type Link = { url: string; anchorText: string | null };

const links = ref<Link[]>([]);
const page = ref(0);
const totalPages = ref(0);
const state = ref<"loading" | "ready" | "failed">("loading");
const more = ref(false);
/* A later page that fails leaves the links already shown in place. */
const moreFailed = ref(false);

async function load(next: number) {
  more.value = next > 0;
  moreFailed.value = false;
  if (next === 0) state.value = "loading";
  try {
    const answer = await $fetch<BingUrlLinksResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/bing/url-links`,
      { query: { url: props.url, page: next } },
    );
    if (!answer.connected) throw new Error("not connected");
    links.value = next === 0 ? answer.links : [...links.value, ...answer.links];
    page.value = answer.page;
    totalPages.value = answer.totalPages;
    state.value = "ready";
  } catch {
    if (next === 0) state.value = "failed";
    else moreFailed.value = true;
  } finally {
    more.value = false;
  }
}

onMounted(() => load(0));
</script>

<template>
  <div class="space-y-1.5 py-1 text-[13px]" data-bing-url-links>
    <p v-if="state === 'loading'" class="text-fg-2">{{ $t("bing.loading") }}</p>
    <p v-else-if="state === 'failed'" class="text-destructive" role="alert">
      {{ $t("bing.backlinks.linksFailed") }}
    </p>
    <p v-else-if="links.length === 0" class="text-fg-2">
      {{ $t("bing.backlinks.noLinksFor") }}
    </p>
    <template v-else>
      <p
        v-for="link in links"
        :key="link.url"
        class="flex flex-wrap items-baseline justify-between gap-x-4"
      >
        <a
          :href="link.url"
          rel="noopener noreferrer nofollow"
          target="_blank"
          class="rh-link min-w-0 font-mono break-all"
        >
          {{ link.url }}
        </a>
        <span v-if="link.anchorText" class="text-fg-2">
          {{ link.anchorText }}
        </span>
      </p>
      <p v-if="moreFailed" class="text-destructive" role="alert">
        {{ $t("bing.backlinks.linksFailed") }}
      </p>
      <button
        v-if="page + 1 < totalPages"
        type="button"
        class="rh-link cursor-pointer"
        :disabled="more"
        @click="load(page + 1)"
      >
        {{ $t("bing.backlinks.more") }}
      </button>
    </template>
  </div>
</template>
