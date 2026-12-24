<script setup lang="ts">
import { localeTag } from "~~/shared/utils/locale-tag";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/* The banner above a Search Performance page while the Bing access has
   expired. The stored data stays on screen under it. */
const props = defineProps<{
  projectId: string;
  /** When the access expired, as an ISO timestamp. */
  since: string | null;
}>();

const { locale } = useI18n();

const date = computed(() =>
  props.since
    ? new Date(props.since).toLocaleDateString(localeTag(locale.value), {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "",
);
const href = computed(() =>
  withOAuthLocale(
    `/api/bing/oauth-start?projectCuid=${encodeURIComponent(props.projectId)}&returnTo=settings-bing`,
    locale.value,
  ),
);
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
    data-bing-reauth
  >
    <p class="text-sm text-amber">
      {{ $t("bing.gate.expired", { date }) }}
    </p>
    <AppCapabilityGate
      capability="google.connect"
      :label="$t('bing.reconnect')"
    >
      <a
        :href="href"
        class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10"
      >
        {{ $t("bing.reconnect") }}
      </a>
    </AppCapabilityGate>
  </div>
</template>
