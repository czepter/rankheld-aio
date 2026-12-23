<script setup lang="ts">
import { useTeams } from "~/composables/useTeams";
import { teamPath } from "~/utils/teams";

/*
 * Which team's properties are listed. Only drawn for somebody who is in a team.
 */
const emit = defineEmits<{ navigate: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const { teams, selected, select } = useTeams();

const createOpen = ref(false);
const trigger = ref<HTMLElement | null>(null);

/* The menu item that opened the dialog is gone when it closes. */
watch(createOpen, (open) => {
  if (!open) setTimeout(() => trigger.value?.focus(), 0);
});

const rows = computed(() => [null, ...teams.value]);
</script>

<template>
  <div data-team-switcher>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button
          ref="trigger"
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-hover"
        >
          <AppTeamTile :name="selected?.name" />
          <span class="min-w-0 flex-1">
            <span
              class="block truncate text-[14.5px] text-fg"
              :title="selected?.name"
            >
              {{ selected ? selected.name : t("teams.all") }}
            </span>
            <span class="block truncate text-[12.5px] text-fg-3">
              {{
                selected
                  ? t(`access.role.${selected.role}`)
                  : t("teams.count", teams.length)
              }}
            </span>
          </span>
          <Icon
            name="lucide:chevrons-up-down"
            class="size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        :collision-padding="8"
        class="w-[15rem]"
      >
        <DropdownMenuItem
          v-for="team in rows"
          :key="team?.cuid ?? 'all'"
          class="max-md:min-h-11"
          :aria-current="
            (team?.cuid ?? null) === (selected?.cuid ?? null)
              ? 'true'
              : undefined
          "
          @select="select(team?.cuid ?? null)"
        >
          <AppTeamTile :name="team?.name" small />
          <span class="min-w-0 flex-1">
            <span class="block wrap-anywhere">
              {{ team ? team.name : t("teams.all") }}
            </span>
            <span v-if="team" class="block text-[12px] text-muted-foreground">
              {{ t(`access.role.${team.role}`) }}
            </span>
          </span>
          <Icon
            v-if="(team?.cuid ?? null) === (selected?.cuid ?? null)"
            name="lucide:check"
            class="size-3.5 text-accent-ink"
          />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem as-child class="max-md:min-h-11">
          <NuxtLink
            :to="localePath(teamPath(teams, selected))"
            @click="emit('navigate')"
          >
            <Icon name="lucide:users" class="size-3.5" />
            {{ t("teams.manage") }}
          </NuxtLink>
        </DropdownMenuItem>
        <DropdownMenuItem class="max-md:min-h-11" @select="createOpen = true">
          <Icon name="lucide:plus" class="size-3.5" />
          {{ t("teams.new") }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <AppTeamCreateDialog
      v-model:open="createOpen"
      @created="emit('navigate')"
    />
  </div>
</template>
