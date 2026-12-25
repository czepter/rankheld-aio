<script setup lang="ts">
import { TEAMS_DATA_KEY } from "~/composables/useTeams";
import { apiError } from "~/utils/analytics-ui";
import { TEAM_NAME_MAX, teamErrorKey, type Team } from "~/utils/teams";

/* Creates a team, chooses it and opens its page. */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean]; created: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const id = useId();
const { choose } = useTeamChoice();

const name = ref("");
const error = ref("");
const pending = ref(false);
const field = ref<HTMLElement | null>(null);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    name.value = "";
    error.value = "";
  },
);

async function fail(message: string) {
  error.value = message;
  await nextTick();
  field.value?.querySelector?.("input")?.focus();
}

async function submit() {
  if (pending.value) return;
  const value = name.value.trim();
  if (!value || value.length > TEAM_NAME_MAX) {
    return fail(t("teams.error.invalid_team_name", { max: TEAM_NAME_MAX }));
  }
  pending.value = true;
  error.value = "";
  try {
    const { team } = await $fetch<{ team: Team }>("/api/teams", {
      method: "POST",
      body: { name: value },
    });
    const { data } = await useAuth().client.getSession();
    if (data?.user) choose(data.user.id, team.cuid);
    await refreshNuxtData(TEAMS_DATA_KEY);
    emit("update:open", false);
    emit("created");
    await navigateTo(localePath(`/team/${team.cuid}`));
  } catch (failure) {
    const { code, data } = apiError(failure);
    await fail(
      t(teamErrorKey(code), {
        max: Number(data.max ?? TEAM_NAME_MAX),
        limit: Number(data.limit),
      }),
    );
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="max-h-[90dvh] overflow-y-auto wrap-anywhere"
      :close-label="t('members.cancel')"
    >
      <DialogHeader>
        <DialogTitle>{{ t("teams.create.title") }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ t("teams.name") }}
        </DialogDescription>
      </DialogHeader>
      <form class="space-y-4" novalidate @submit.prevent="submit">
        <div ref="field" class="space-y-1.5">
          <label :for="`${id}-name`" class="block text-sm text-fg">
            {{ t("teams.name") }}
          </label>
          <Input
            :id="`${id}-name`"
            v-model="name"
            class="max-sm:h-11"
            autocomplete="off"
            :maxlength="TEAM_NAME_MAX"
            :readonly="pending"
            :aria-invalid="error ? 'true' : undefined"
            :aria-describedby="error ? `${id}-error` : undefined"
          />
          <p
            v-if="error"
            :id="`${id}-error`"
            class="text-sm text-destructive"
            role="alert"
          >
            {{ error }}
          </p>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            class="max-sm:h-11"
            :disabled="pending"
            @click="emit('update:open', false)"
          >
            {{ t("members.cancel") }}
          </Button>
          <Button type="submit" class="max-sm:h-11" :loading="pending">
            {{ t("teams.create.submit") }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
