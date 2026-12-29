<script setup lang="ts">
import { useTeams } from "~/composables/useTeams";
import { formatInboxTime, inboxPath, inboxTimeKey } from "~/utils/inbox";
import { focusPopoverPanel } from "~/utils/popover-focus";
import { sectionState, type SectionStatus } from "~/utils/section-state";
import type { UserNotificationsResponse } from "~~/shared/types/user-notifications";

/* The header's bell. It lists stored conditions; nothing records what was
   seen, so there is no badge or count on the button. */
const localePath = useLocalePath();
const route = useRoute();
const { locale } = useI18n();
const teamList = useTeams();
const selectedTeamCuid = computed(() => teamList.selected.value?.cuid ?? null);

const open = ref(false);
const status = ref<SectionStatus>("idle");
const data = shallowRef<UserNotificationsResponse | null>(null);
let sequence = 0;

/* Fetched in the browser, on every open. An earlier answer is dropped first,
   so it cannot pass for the current one. */
async function load() {
  const current = ++sequence;
  status.value = "pending";
  data.value = null;
  try {
    await teamList.ready;
    if (current !== sequence) return;
    const teamCuid = selectedTeamCuid.value;
    const answer = await $fetch<UserNotificationsResponse>(
      "/api/user/notifications",
      { query: teamCuid ? { team: teamCuid } : undefined },
    );
    if (current !== sequence) return;
    data.value = answer;
    status.value = "success";
  } catch {
    if (current === sequence) status.value = "error";
  }
}

watch(open, (isOpen) => {
  if (isOpen) void load();
});
watch(selectedTeamCuid, () => {
  if (open.value) {
    void load();
  } else {
    sequence++;
    data.value = null;
    status.value = "idle";
  }
});
watch(
  () => route.fullPath,
  () => {
    open.value = false;
  },
);

const state = computed(() => sectionState(status.value, data.value));
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-fg-2 transition-colors hover:bg-hover hover:text-fg"
        :aria-label="$t('inbox.title')"
      >
        <Icon name="lucide:bell" class="size-4" aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      :collision-padding="12"
      class="max-h-[min(70dvh,480px)] w-[min(360px,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border-overlay-line bg-overlay p-0 text-fg"
      :aria-label="$t('inbox.title')"
      @open-auto-focus="focusPopoverPanel"
    >
      <h2 class="border-b border-line px-4 py-3 text-[15px] font-medium">
        {{ $t("inbox.title") }}
      </h2>

      <p
        v-if="state !== 'ready'"
        class="px-4 py-3 text-sm text-fg-2"
        :role="state === 'failed' ? 'alert' : 'status'"
      >
        {{ $t(state === "failed" ? "inbox.failed" : "inbox.loading") }}
      </p>
      <p
        v-else-if="data!.items.length === 0"
        class="px-4 py-3 text-sm text-fg-2"
        role="status"
      >
        {{ $t("inbox.empty") }}
      </p>
      <template v-else>
        <ul>
          <li
            v-for="item in data!.items"
            :key="`${item.kind}-${item.project.id}`"
            class="border-b border-line-soft last:border-b-0"
          >
            <NuxtLink
              :to="localePath(inboxPath(item))"
              class="block px-4 py-3 no-underline hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              @click="open = false"
            >
              <span class="block text-sm font-medium text-fg">
                {{ $t(`inbox.kind.${item.kind}`) }}
              </span>
              <span class="block text-[13px] break-words text-fg-2">
                {{ item.project.name }}
              </span>
              <span class="block text-[13px] text-fg-2">
                {{
                  $t(inboxTimeKey(item), {
                    time: formatInboxTime(item.at, locale),
                    count: item.count ?? 0,
                  })
                }}
              </span>
            </NuxtLink>
          </li>
        </ul>
        <p
          v-if="data!.more"
          class="border-t border-line px-4 py-3 text-[13px] text-fg-2"
        >
          {{ $t("inbox.more") }}
        </p>
      </template>
    </PopoverContent>
  </Popover>
</template>
