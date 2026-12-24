<script setup lang="ts">
import { useBingStatus } from "~/composables/useBingStatus";
import { localeTag } from "~~/shared/utils/locale-tag";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * Wraps a page that shows Bing data. Without a Bing site it says so and links
 * to the settings, while the connection is loading or its status failed it says
 * that, and once the connection needs the user a banner sits above the page,
 * which still shows what is stored.
 */
const props = defineProps<{ projectId: string }>();

const { locale } = useI18n();
const localePath = useLocalePath();
const {
  data: status,
  status: request,
  error,
} = useBingStatus(() => props.projectId);

const settingsPath = computed(() =>
  localePath(`/project/${props.projectId}/settings/search-console`),
);
const oauthStartHref = computed(() =>
  withOAuthLocale(
    `/api/bing/oauth-start?projectCuid=${encodeURIComponent(props.projectId)}&returnTo=settings-bing`,
    locale.value,
  ),
);

const view = computed<"loading" | "failed" | "missing" | "ready">(() => {
  if (error.value) return "failed";
  if (!status.value) return request.value === "success" ? "failed" : "loading";
  return status.value.connected ? "ready" : "missing";
});
const reauth = computed(() => status.value?.gate === "reauth");
const reauthDate = computed(() =>
  status.value?.reauthRequiredAt
    ? new Date(status.value.reauthRequiredAt).toLocaleDateString(
        localeTag(locale.value),
        { day: "2-digit", month: "2-digit", year: "numeric" },
      )
    : "",
);
</script>

<template>
  <div class="space-y-6" data-bing-gate>
    <RhCard v-if="view === 'loading'">
      <p class="text-sm text-fg-2">{{ $t("bing.loading") }}</p>
    </RhCard>
    <RhCard v-else-if="view === 'failed'">
      <p class="text-sm text-destructive" role="alert">
        {{ $t("bing.loadFailed") }}
      </p>
    </RhCard>
    <RhCard v-else-if="view === 'missing'">
      <p class="text-[15px] font-medium text-fg">
        {{ $t("bing.notConnected") }}
      </p>
      <p class="mt-1 text-sm text-fg-2">{{ $t("bing.gate.notConnected") }}</p>
      <RhButton :to="settingsPath" class="mt-4">
        {{ $t("bing.gate.toSettings") }}
      </RhButton>
    </RhCard>
    <template v-else>
      <div
        v-if="reauth"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
        data-bing-reauth
      >
        <p class="text-sm text-amber">
          {{ $t("bing.gate.expired", { date: reauthDate }) }}
        </p>
        <AppCapabilityGate
          capability="google.connect"
          :label="$t('bing.reconnect')"
        >
          <a
            :href="oauthStartHref"
            class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10"
          >
            {{ $t("bing.reconnect") }}
          </a>
        </AppCapabilityGate>
      </div>
      <slot />
    </template>
  </div>
</template>
