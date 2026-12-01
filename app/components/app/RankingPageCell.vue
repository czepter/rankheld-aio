<script setup lang="ts">
import { computed } from "vue";
import { displayUrl } from "~/utils/prototype-format";

const props = defineProps<{
  url: string | null;
  title: string | null;
  cannibalizationUrls: string[];
  /**
   * Internal route of the matching project page (/onpage/pages/:cuid). Null
   * when the ranking URL has no page record — a page that was never crawled or
   * is a redirect/404 has no detail route, so the live URL stays the target.
   */
  to?: string | null;
  /** For a narrow column: the link's tooltip also names the full title. */
  titleInTooltip?: boolean;
}>();

const { t } = useI18n();

const displayPath = computed(() => (props.url ? displayUrl(props.url) : null));

const displayTitle = computed(
  () => props.title || t("serp.keywordsPage.rankingPage.untitled"),
);

const linkTooltip = (action: string) =>
  props.titleInTooltip ? `${displayTitle.value} · ${action}` : action;
</script>

<template>
  <div v-if="url" class="min-w-0">
    <NuxtLink
      v-if="to"
      :to="to"
      :title="linkTooltip(t('serp.keywordsPage.rankingPage.openPageDetail'))"
      class="relative z-10 block truncate text-[13px] font-medium text-foreground hover:text-primary"
      @click.stop
    >
      {{ displayTitle }}
    </NuxtLink>
    <a
      v-else
      :href="url"
      target="_blank"
      rel="noopener noreferrer"
      :title="linkTooltip(t('serp.keywordsPage.rankingPage.openInNewTab'))"
      class="relative z-10 block truncate text-[13px] font-medium text-foreground hover:text-primary"
      @click.stop
    >
      {{ displayTitle }}
      <Icon
        name="lucide:external-link"
        class="ml-0.5 inline size-3 align-[-1px]"
        aria-hidden="true"
      />
    </a>
    <div class="flex items-center gap-1.5">
      <span class="truncate text-[11px] text-muted-foreground" :title="url">
        {{ displayPath }}
      </span>
      <Icon
        v-if="cannibalizationUrls.length > 0"
        name="lucide:triangle-alert"
        class="size-3 shrink-0 text-warning"
        :title="
          t('serp.rankings.cannibalizationTooltip', {
            url: cannibalizationUrls[0],
          })
        "
      />
    </div>
  </div>
  <span v-else class="text-[11px] italic text-muted-foreground/70">{{
    t("serp.keywordsPage.rankingPage.none")
  }}</span>
</template>
