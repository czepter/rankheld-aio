<script setup lang="ts">
import type {
  AnalyticsProperty,
  AnalyticsStatus,
  ProviderInfo,
} from "~/utils/analytics-types";
import { PROJECTS_DATA_KEY } from "~/composables/useProjectData";
import { apiError, daysBetween, formatDate } from "~/utils/analytics-ui";
import type { AnalyticsProviderId } from "~~/shared/utils/analytics-sources";

/* The setup until a source is connected, then its state. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.title",
});

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const { data, error, pending, refresh } = await useAsyncData(
  `analytics-settings:${projectId}`,
  async () => {
    const [status, list] = await Promise.all([
      $fetch<AnalyticsStatus>(`${base}/analytics/status`, { headers }),
      $fetch<{ providers: ProviderInfo[] }>("/api/analytics/providers", {
        headers,
      }),
    ]);
    return { status, providers: list.providers };
  },
);

/* A failed reload empties `data`. The last answer stays on screen, so a
   running backfill keeps being read. */
const shown = shallowRef(data.value);
watch(data, (value) => {
  if (value) shown.value = value;
});

const hidden = computed(() => shown.value?.status.access.visible === false);
const canConnect = computed(
  () => shown.value?.status.access.canConnect ?? false,
);
/* Nothing to do and nothing to read: on to the Search Console settings, with
   the sign-in's answer if there is one. */
const leave = () =>
  navigateTo(
    {
      path: localePath(`/project/${projectId}/settings/search-console`),
      query: typeof route.query.ga === "string" ? { ga: route.query.ga } : {},
    },
    { replace: true },
  );
if (hidden.value) await leave();
watch(hidden, (value) => {
  if (value) void leave();
});

const property = computed(() => shown.value?.status.property ?? null);
const connected = computed(
  () => !!property.value && !property.value.disconnectedAt,
);
/* A disconnected source that still has days shows them until it is replaced. */
const kept = computed(() =>
  property.value?.disconnectedAt && property.value.dataFrom
    ? property.value
    : null,
);
const keptDays = computed(() =>
  kept.value ? daysBetween(kept.value.dataFrom!, kept.value.dataTo!) : 0,
);

/* What Google's sign-in put into the address. */
const query = (name: string) =>
  typeof route.query[name] === "string" ? route.query[name] : null;
const googleConnectionId = computed(() =>
  query("ga") === "select" ? Number(query("connectionId")) || null : null,
);
const googleProblem = computed(() =>
  ["missing-refresh-token", "missing-scope", "sign-in-expired"].includes(
    query("ga") ?? "",
  )
    ? query("ga")
    : null,
);

/* "Neu verbinden", "Quelle wechseln" and the like open the form. */
const chosen = ref<AnalyticsProviderId | null>(null);
const formOpen = ref(false);
const previousSource = ref<string | null>(null);
const showSetup = computed(
  () => !connected.value && (!kept.value || formOpen.value),
);

async function openSetup(
  from: AnalyticsProperty,
  mode: "source" | "site" | "reconnect",
) {
  previousSource.value = shown.value?.status.providerName ?? null;
  chosen.value = mode === "source" ? null : shown.value!.status.provider;
  formOpen.value = true;
  await refresh();
}

async function onConnected() {
  formOpen.value = false;
  if (query("ga")) {
    await router.replace({
      query: { ...route.query, ga: undefined, connectionId: undefined },
    });
  }
  await refresh();
}

/* Disconnecting can take the analytics areas away: the navigation reads the
   project list. */
async function refreshAccess() {
  await Promise.all([refresh(), refreshNuxtData(PROJECTS_DATA_KEY)]);
}

const deleting = ref(false);
const deleteError = ref("");
async function deleteStored() {
  deleting.value = true;
  deleteError.value = "";
  try {
    await $fetch(`${base}/analytics-connect`, {
      method: "DELETE",
      body: { deleteData: true },
    });
    await refreshAccess();
  } catch (failure) {
    deleteError.value =
      apiError(failure).messages?.de ?? t("analyticsUi.disconnect.failed");
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <p v-if="hidden" />
  <p v-else-if="!shown && pending" class="text-sm text-fg-2">
    {{ t("analyticsUi.common.loading") }}
  </p>
  <div v-else class="space-y-6">
    <RhCard v-if="!shown || error">
      <p class="text-sm text-destructive" role="alert">
        {{ t("analyticsUi.common.statusFailed") }}
      </p>
      <Button variant="outline" size="sm" class="mt-3" @click="refresh()">
        {{ t("analyticsUi.common.retry") }}
      </Button>
    </RhCard>
    <AppIntegrationsAnalyticsConnected
      v-if="shown && connected"
      :key="property!.cuid"
      :project-id="projectId"
      :status="shown.status"
      @refresh="refreshAccess()"
      @setup="openSetup"
    />
    <template v-else-if="shown">
      <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
        {{ t("analyticsUi.title") }}
      </h2>

      <RhCard v-if="kept" data-disconnected>
        <p class="text-[15px] font-medium text-fg">
          {{
            t("analyticsUi.connected.disconnectedSince", {
              date: formatDate(kept.disconnectedAt!, locale),
            })
          }}
        </p>
        <p class="mt-1 text-sm text-fg-2">
          {{
            t("analyticsUi.connected.disconnectedText", {
              days: keptDays,
              date: formatDate(kept.disconnectedAt!, locale),
            })
          }}
        </p>
        <p
          v-if="deleteError"
          class="mt-2 text-sm text-destructive"
          role="alert"
        >
          {{ deleteError }}
        </p>
        <div class="mt-4 flex flex-wrap gap-2">
          <AppCapabilityGate
            v-if="canConnect"
            capability="google.connect"
            :label="t('analyticsUi.connected.reconnect')"
          >
            <Button size="sm" @click="openSetup(kept, 'reconnect')">
              {{ t("analyticsUi.connected.reconnect") }}
            </Button>
          </AppCapabilityGate>
          <AppCapabilityGate capability="google.connect">
            <Button
              size="sm"
              variant="outline"
              :loading="deleting"
              @click="deleteStored"
            >
              {{ t("analyticsUi.connected.deleteStored") }}
            </Button>
          </AppCapabilityGate>
        </div>
      </RhCard>

      <AppCapabilityGate
        v-if="canConnect && (showSetup || googleConnectionId || googleProblem)"
        capability="google.connect"
        :label="t('analyticsUi.common.connect')"
      >
        <AppIntegrationsAnalyticsSetup
          :project-id="projectId"
          :providers="shown.providers"
          :initial-provider="chosen"
          :stored="kept"
          :stored-source="previousSource ?? shown.status.providerName"
          :google-connection-id="googleConnectionId"
          :google-problem="googleProblem"
          @connected="onConnected"
        />
      </AppCapabilityGate>
    </template>
  </div>
</template>
