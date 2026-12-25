<script setup lang="ts">
import type { OnpageEvent } from "~~/shared/types/onpage-events";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import {
  categoryLabel,
  eventChip,
  eventDetail,
  eventLabel,
  eventLink,
  eventPath,
  eventTime,
  severityLabel,
  urlListRest,
} from "~/utils/onpage-events";

/*
 * One detected change: time, severity, what happened and to which page or
 * sitemap, the before and after, and the kind at the right. A sitemap change
 * unfolds into the URLs it added and removed.
 */
const props = defineProps<{
  event: OnpageEvent;
  projectId: string;
  /** The property's domain, to print URLs as paths. */
  domain: string;
  /** Overview card: no kind column, a narrower row. */
  compact?: boolean;
}>();

const localePath = useLocalePath();
const { t } = useI18n();
const open = ref(false);

const link = computed(() => {
  const path = eventLink(props.event, props.projectId);
  return path ? localePath(path) : null;
});
const chip = computed(() => eventChip(props.event, t));
const detail = computed(() => eventDetail(props.event, props.domain, t));
const rest = computed(() => urlListRest(props.event));

const hasUrls = computed(
  () =>
    props.event.kind === "sitemap-changed" &&
    ((props.event.data.addedUrls?.length ?? 0) > 0 ||
      (props.event.data.removedUrls?.length ?? 0) > 0),
);

const DOT_CLASS = {
  err: "bg-red",
  warn: "bg-amber",
  info: "bg-blue",
} as const;
</script>

<template>
  <li
    class="grid grid-cols-[44px_10px_minmax(0,1fr)] items-center gap-x-3 border-b border-line-soft px-1 py-3 hover:bg-card-2 sm:grid-cols-[52px_14px_minmax(0,1fr)_auto_auto] sm:gap-x-3.5"
  >
    <time :datetime="event.at" class="text-[13px] text-fg-2 tabular-nums">
      {{ eventTime(event.at) }}
    </time>
    <span
      class="size-2 rounded-full"
      :class="DOT_CLASS[event.severity]"
      role="img"
      :aria-label="severityLabel(event.severity, t)"
    />
    <div class="min-w-0">
      <div class="flex min-w-0 items-baseline gap-2.5">
        <span class="shrink-0 text-[14px] whitespace-nowrap text-fg">
          {{ eventLabel(event, t) }}
        </span>
        <NuxtLink
          v-if="link"
          :to="link"
          class="min-w-0 truncate font-mono text-[13.5px] text-blue-ink"
          :title="event.url"
        >
          {{ eventPath(event, domain, t) }}
        </NuxtLink>
        <span
          v-else
          class="min-w-0 truncate font-mono text-[13.5px] text-fg-2"
          :title="event.url"
        >
          {{ eventPath(event, domain, t) }}
        </span>
      </div>
      <p class="mt-[3px] truncate text-[13.5px] text-fg-2">
        <template v-for="(part, index) in detail" :key="index">
          <b v-if="part.kind === 'strong'" class="font-medium text-fg">{{
            part.text
          }}</b>
          <span v-else-if="part.kind === 'arrow'" class="mx-1.5 text-fg-3">{{
            part.text
          }}</span>
          <template v-else>{{ part.text }}</template>
        </template>
      </p>
    </div>
    <div
      v-if="chip || hasUrls"
      class="col-start-3 mt-1.5 sm:col-start-auto sm:mt-0"
    >
      <RhChip v-if="chip" :tone="chip.hot ? 'warn' : 'neutral'">
        {{ chip.text }}
      </RhChip>
      <button
        v-else
        type="button"
        class="cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-ring"
        :aria-expanded="open"
        @click="open = !open"
      >
        <RhChip>{{
          open ? t("onpageEvents.collapse") : t("onpageEvents.showUrls")
        }}</RhChip>
      </button>
    </div>
    <span v-else class="hidden sm:block" />
    <span
      v-if="!compact"
      class="hidden w-[104px] text-right text-[13px] whitespace-nowrap text-fg-3 sm:block"
    >
      {{ categoryLabel(event.category, t) }}
    </span>
    <span v-else class="hidden sm:block" />

    <div
      v-if="open && hasUrls"
      class="col-span-full mt-2 grid grid-cols-1 gap-x-6 gap-y-1 rounded-lg bg-card p-3 font-mono text-[12.5px] text-fg-2 sm:col-[3/-1] sm:grid-cols-2"
    >
      <span
        v-for="url in event.data.addedUrls"
        :key="`+${url}`"
        class="truncate before:text-green before:content-['+_']"
        :title="url"
      >
        {{ displayProjectRelativeUrl(url, domain) }}
      </span>
      <span
        v-for="url in event.data.removedUrls"
        :key="`-${url}`"
        class="truncate before:text-red before:content-['−_']"
        :title="url"
      >
        {{ displayProjectRelativeUrl(url, domain) }}
      </span>
      <p
        v-if="rest.added > 0 || rest.removed > 0"
        class="col-span-full mt-1 font-sans text-[13px] text-fg-3"
      >
        <template v-if="rest.added > 0">
          {{
            t("onpageEvents.moreAdded", {
              n: rest.added.toLocaleString("de-DE"),
            })
          }}
        </template>
        <template v-if="rest.added > 0 && rest.removed > 0"> · </template>
        <template v-if="rest.removed > 0">
          {{
            t("onpageEvents.moreRemoved", {
              n: rest.removed.toLocaleString("de-DE"),
            })
          }}
        </template>
      </p>
    </div>
  </li>
</template>
