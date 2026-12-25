<script setup lang="ts">
/* The owner's switch for the weekly ranking report of a property (RANKH-150).
   The mail links here with `?section=weekly-report`. Nobody else is shown it;
   the server refuses them. */
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";

const props = defineProps<{
  projectId: string;
  property: string;
}>();

type WeeklyReport = { enabled: boolean; projectMailsOff: boolean };

const { t } = useI18n();
const route = useRoute();
const localePath = useLocalePath();
const base = `/api/projects/${encodeURIComponent(props.projectId)}/weekly-report`;

/* Without a role (teams off) only the owner can open the property at all. */
const { role } = useProjectCapabilities(() => props.projectId);
const isOwner = computed(() => role.value === null || role.value === "owner");

const state = useAsyncData(
  `weekly-report:${props.projectId}`,
  () => $fetch<WeeklyReport>(base),
  /* Never from an earlier visit: a hand-over switches the report back on. */
  {
    server: false,
    lazy: true,
    immediate: isOwner.value,
    getCachedData: () => undefined,
  },
);
const report = computed(() => state.data.value ?? null);
const failed = computed(() => !!state.error.value);
const refused = computed(() =>
  [403, 404].includes(
    (state.error.value as { statusCode?: number } | null)?.statusCode ?? 0,
  ),
);
const saving = ref(false);
const saveFailed = ref(false);

async function toggle(next: boolean) {
  if (saving.value || next === report.value?.enabled) return;
  saving.value = true;
  try {
    state.data.value = await $fetch<WeeklyReport>(base, {
      method: "PUT",
      body: { enabled: next },
    });
    saveFailed.value = false;
  } catch {
    saveFailed.value = true;
    await state.refresh();
  } finally {
    saving.value = false;
  }
}

/* Coming from the mail: bring the card into view once and focus the switch. */
let shown = false;
watch(
  [() => route.query.section, report],
  async ([section]) => {
    if (shown || section !== "weekly-report" || !report.value) return;
    shown = true;
    await nextTick();
    const card = document.getElementById("weekly-report");
    card?.scrollIntoView({ block: "start" });
    const target =
      card?.querySelector<HTMLElement>('[role="switch"]') ??
      card?.querySelector<HTMLElement>("h3");
    target?.focus({ preventScroll: true });
  },
  { immediate: true },
);
</script>

<template>
  <RhCard
    v-if="isOwner && !refused"
    id="weekly-report"
    class="scroll-mt-20"
    data-weekly-report
  >
    <div class="flex items-center gap-4">
      <div class="min-w-0 flex-1 wrap-anywhere">
        <h3
          tabindex="-1"
          class="flex flex-wrap items-center gap-2 text-[15px] font-medium text-fg"
        >
          {{ t("weeklyReport.title") }}
          <template v-if="report && !failed">
            <RhChip v-if="report.projectMailsOff" tone="warn">
              {{ t("weeklyReport.paused") }}
            </RhChip>
            <RhChip v-else-if="!report.enabled" tone="warn">
              {{ t("weeklyReport.off") }}
            </RhChip>
          </template>
        </h3>
        <div v-if="failed" class="mt-1.5">
          <p role="alert" class="text-sm text-fg-2">
            {{ t("weeklyReport.loadFailed") }}
          </p>
          <Button
            type="button"
            variant="outline"
            class="mt-3"
            @click="state.refresh()"
          >
            {{ t("weeklyReport.retry") }}
          </Button>
        </div>
        <p v-else-if="!report" role="status" class="mt-1.5 text-sm text-fg-2">
          {{ t("weeklyReport.loading") }}
        </p>
        <p v-else-if="report.projectMailsOff" class="mt-1.5 text-sm text-fg-2">
          {{ t("weeklyReport.mailsOff", { property }) }}
          <NuxtLink
            :to="localePath(`/project/${projectId}/settings/members`)"
            class="text-fg underline underline-offset-2"
          >
            {{ t("weeklyReport.mailsOffLink") }}
          </NuxtLink>
        </p>
        <p v-else class="mt-1.5 text-sm text-fg-2">
          {{
            report.enabled
              ? t("weeklyReport.on")
              : t("weeklyReport.offText", { property })
          }}
        </p>
        <p
          v-if="saveFailed && !failed"
          role="alert"
          class="mt-2 text-sm text-red"
        >
          {{ t("weeklyReport.saveFailed") }}
        </p>
      </div>
      <!-- The label makes the whole 44 px square a target on a phone. -->
      <label
        v-if="report && !failed && !report.projectMailsOff"
        class="-m-3 flex shrink-0 cursor-pointer items-center p-3"
      >
        <Switch
          :model-value="report.enabled"
          :aria-disabled="saving || undefined"
          class="aria-disabled:opacity-50"
          :aria-label="t('weeklyReport.switchLabel', { property })"
          @update:model-value="toggle"
        />
      </label>
    </div>
  </RhCard>
</template>
