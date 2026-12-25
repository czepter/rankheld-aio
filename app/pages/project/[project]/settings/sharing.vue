<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { useProjectList } from "~/composables/useProjectData";
import {
  shareAreaNames,
  shareLinkSummary,
  sharedPagePath,
} from "~/utils/share-links";
import {
  formatDateTime,
  formatTimestampDay,
} from "~~/shared/utils/detail-format";
import type { ShareLink, ShareLinkListResponse } from "~~/shared/types/share";

definePageMeta({ middleware: "auth", layout: "app", title: "sharing.title" });

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const projectId = route.params.project as string;

await useProjectList();
const { can } = useProjectCapabilities();

/* Read in the browser: the dates are the reader's. */
const request = useAsyncData(
  `share-links:${projectId}`,
  () =>
    can("share.manage")
      ? $fetch<ShareLinkListResponse>(
          `/api/projects/${encodeURIComponent(projectId)}/share-links`,
        )
      : Promise.resolve({ links: [] } as ShareLinkListResponse),
  { server: false, lazy: true },
);

const links = computed(() => request.data.value?.links ?? []);
const open = computed(() =>
  links.value.filter((link) => link.status === "active"),
);
const ended = computed(() =>
  links.value.filter((link) => link.status !== "active"),
);
const failed = computed(() => request.status.value === "error");
const loading = computed(() => !failed.value && !request.data.value);

const tables = computed(() => [
  ...(open.value.length > 0
    ? [{ key: "open", ended: false, rows: open.value }]
    : []),
  ...(ended.value.length > 0
    ? [{ key: "ended", ended: true, rows: ended.value }]
    : []),
]);

/* The overview has no name of its own; its page is called like this. */
const pageName = (link: ShareLink) =>
  link.view === "project"
    ? t("sharing.view.project")
    : (link.targetLabel ?? "SERP Tracking");
const kind = (link: ShareLink) =>
  link.areas ? shareAreaNames(t, link.areas) : t(`sharing.view.${link.view}`);

const sharing = ref(false);
useReturnFocus(sharing);

const revoking = ref<ShareLink | null>(null);
const heading = ref<HTMLElement | null>(null);
let removed = false;

function ask(link: ShareLink) {
  removed = false;
  revoking.value = link;
}
async function reload() {
  removed = true;
  await request.refresh();
}
/* The row that had the focus moves away. */
function returnFocus(event: Event) {
  if (!removed) return;
  event.preventDefault();
  heading.value?.focus();
}
</script>

<template>
  <div class="space-y-5" data-settings-sharing>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2
        ref="heading"
        tabindex="-1"
        class="font-serif text-[23px] leading-tight font-normal text-fg"
      >
        {{ t("sharing.title") }}
      </h2>
      <RhButton v-if="can('share.manage')" @click="sharing = true">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
        {{ t("sharing.projectTitle") }}
      </RhButton>
    </div>

    <AppWriteOnlyPage capability="share.manage">
      <RhCard v-if="failed" role="alert">
        <p class="text-[15px] text-fg">{{ t("sharing.loadFailed") }}</p>
        <RhButton class="mt-4" variant="secondary" @click="request.refresh()">
          {{ t("sharing.retry") }}
        </RhButton>
      </RhCard>

      <RhCard v-else-if="loading">
        <p class="text-sm text-fg-2" role="status">
          {{ t("sharing.loading") }}
        </p>
      </RhCard>

      <template v-else>
        <RhCard v-if="open.length === 0">
          <AppEmptyState icon="lucide:share-2" :title="t('sharing.empty')" />
        </RhCard>

        <component
          :is="table.ended ? 'details' : 'div'"
          v-for="table in tables"
          :key="table.key"
          :data-share-table="table.key"
          class="group"
        >
          <summary
            v-if="table.ended"
            class="mb-3 flex cursor-pointer list-none items-center gap-2 text-[15px] text-fg-2 [&::-webkit-details-marker]:hidden"
          >
            <Icon
              name="lucide:chevron-right"
              class="size-4 group-open:rotate-90"
              aria-hidden="true"
            />
            {{ t("sharing.ended", { count: table.rows.length }) }}
          </summary>
          <div class="rounded-xl bg-card px-2 py-1 shadow-card">
            <AppTableScroll :label="t('sharing.title')">
              <table class="rh-table">
                <thead>
                  <tr>
                    <th scope="col">{{ t("sharing.column.content") }}</th>
                    <th scope="col">{{ t("sharing.periodLabel") }}</th>
                    <th scope="col">{{ t("sharing.column.created") }}</th>
                    <th scope="col">{{ t("sharing.column.expires") }}</th>
                    <th scope="col">{{ t("sharing.column.opened") }}</th>
                    <th scope="col">
                      <span class="sr-only">
                        {{
                          t(
                            table.ended
                              ? "sharing.column.status"
                              : "sharing.column.action",
                          )
                        }}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="link in table.rows" :key="link.cuid">
                    <!-- Wraps, so three areas never push the revoke button out of view. -->
                    <td class="min-w-44 !whitespace-normal">
                      <NuxtLink
                        :to="localePath(sharedPagePath(projectId, link))"
                        class="rh-link"
                      >
                        {{ pageName(link) }}
                      </NuxtLink>
                      <div class="mt-px text-[12.5px] text-fg-2">
                        {{ kind(link) }} ·
                        {{ t(`sharing.language.${link.locale}`) }}
                      </div>
                    </td>
                    <td>{{ t(`sharing.period.${link.periodDays}`) }}</td>
                    <td>{{ formatTimestampDay(link.createdAt, locale) }}</td>
                    <td>
                      {{
                        link.expiresAt
                          ? formatTimestampDay(link.expiresAt, locale)
                          : t("sharing.noExpiry")
                      }}
                    </td>
                    <td>
                      <template v-if="link.lastAccessedAt">
                        {{ formatDateTime(link.lastAccessedAt, locale) }}
                      </template>
                      <span v-else class="text-fg-3">
                        {{ t("sharing.never") }}
                      </span>
                    </td>
                    <td class="text-right">
                      <span v-if="table.ended" class="text-fg-2">
                        {{ t(`sharing.status.${link.status}`) }}
                      </span>
                      <button
                        v-else
                        type="button"
                        class="cursor-pointer text-[13.5px] text-red underline underline-offset-[3px]"
                        :aria-label="
                          t('sharing.revokeNamed', {
                            name: `${pageName(link)}, ${shareLinkSummary(t, locale, link)}`,
                          })
                        "
                        @click="ask(link)"
                      >
                        {{ t("sharing.revoke") }}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </AppTableScroll>
          </div>
        </component>
      </template>

      <AppShareRevokeDialog
        :project-id="projectId"
        :link="revoking"
        :lead="
          revoking
            ? `${pageName(revoking)} · ${shareLinkSummary(t, locale, revoking)}`
            : ''
        "
        @close="revoking = null"
        @revoked="reload"
        @closed="returnFocus"
      />
    </AppWriteOnlyPage>

    <!-- Outside the list's states, so a reload never takes the address away. -->
    <AppShareDialog
      v-if="can('share.manage')"
      v-model:open="sharing"
      :project-id="projectId"
      view="project"
      @changed="request.refresh()"
    />
  </div>
</template>
