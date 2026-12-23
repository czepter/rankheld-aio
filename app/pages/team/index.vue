<script setup lang="ts">
import { useTeams } from "~/composables/useTeams";

/* The person's teams; without one, the offer to create it. */
definePageMeta({ middleware: "auth", layout: "app", title: "teams.title" });

const { t } = useI18n();
const localePath = useLocalePath();
const list = useTeams();
const { enabled, teams, status } = list;
await list.ready;

/* Teams off: the page does not exist. A failed request says nothing about it. */
if (status.value === "success" && !enabled.value) {
  throw createError({
    statusCode: 404,
    statusMessage: "Page not found",
    fatal: true,
  });
}

const createOpen = ref(false);
const createButton = ref<{ $el: HTMLElement } | null>(null);
watch(createOpen, (open) => {
  if (!open) setTimeout(() => createButton.value?.$el.focus(), 0);
});
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14 max-sm:px-4">
    <RhPageHeader :title="t('teams.title')">
      <template v-if="status === 'success'" #actions>
        <RhButton
          ref="createButton"
          class="max-sm:h-11"
          @click="createOpen = true"
        >
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          {{ t("teams.create.title") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <RhCard v-if="status === 'error'" class="mt-[30px]" role="alert">
      <p class="text-[15px] text-fg">{{ t("teams.loadFailed") }}</p>
      <RhButton
        class="mt-4 max-sm:h-11"
        variant="secondary"
        @click="list.refresh()"
      >
        {{ t("members.retry") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="status !== 'success'" class="mt-[30px]">
      <p class="text-sm text-fg-2" role="status">{{ t("teams.loading") }}</p>
    </RhCard>

    <RhCard v-else-if="!teams.length" class="mt-[30px]">
      <p class="text-sm text-fg-2">{{ t("teams.none") }}</p>
    </RhCard>

    <RhCard v-else class="mt-[30px] max-w-3xl">
      <ul class="divide-y divide-line-soft">
        <li v-for="team in teams" :key="team.cuid">
          <NuxtLink
            :to="localePath(`/team/${team.cuid}`)"
            class="flex min-h-14 items-center gap-3 py-2.5 no-underline"
          >
            <AppTeamTile :name="team.name" />
            <span class="min-w-0 flex-1">
              <span class="block wrap-anywhere text-fg">{{ team.name }}</span>
              <span class="block text-[13px] text-fg-2">
                {{ t(`access.role.${team.role}`) }} ·
                {{ t("teams.people", team.memberCount) }} ·
                {{ t("nav.sidebar.propertyCount", team.propertyCount) }}
              </span>
            </span>
            <Icon
              name="lucide:chevron-right"
              class="size-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
          </NuxtLink>
        </li>
      </ul>
    </RhCard>

    <AppTeamCreateDialog v-model:open="createOpen" />
  </div>
</template>
