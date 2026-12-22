<script setup lang="ts">
import type { ProjectSummary } from "~/composables/useProjectData";
import { apiError } from "~/utils/analytics-ui";
import { displayDomain } from "~/utils/prototype-format";
import { PROPERTIES_PER_CALL, teamErrorKey, type Team } from "~/utils/teams";

/*
 * Puts own properties into a team. One that is in another team moves, and the
 * dialog says so before it is confirmed.
 */
const props = defineProps<{
  open: boolean;
  team: Team;
  /** The caller's own properties that are not in this team. */
  candidates: ProjectSummary[];
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  added: [count: number];
  /* The team or a property is not what this dialog showed any more. */
  stale: [];
}>();

const { t } = useI18n();
const id = useId();

const chosen = ref<string[]>([]);
const error = ref("");
const pending = ref(false);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    chosen.value = [];
    error.value = "";
  },
);

const picked = computed(() =>
  props.candidates.filter((project) => chosen.value.includes(project.id)),
);
/* Those that are taken away from another team. */
const moved = computed(() => picked.value.filter((project) => project.team));
const full = computed(() => picked.value.length >= PROPERTIES_PER_CALL);

function toggle(projectId: string, on: boolean) {
  chosen.value = on
    ? [...chosen.value, projectId]
    : chosen.value.filter((value) => value !== projectId);
}

async function submit() {
  if (pending.value || !picked.value.length) return;
  pending.value = true;
  error.value = "";
  try {
    const { added } = await $fetch<{ added: number }>(
      `/api/teams/${encodeURIComponent(props.team.cuid)}/properties`,
      {
        method: "POST",
        body: { projectCuids: picked.value.map((project) => project.id) },
      },
    );
    emit("update:open", false);
    emit("added", added);
  } catch (failure) {
    const { code, data } = apiError(failure);
    error.value = t(teamErrorKey(code), {
      max: Number(data.max ?? PROPERTIES_PER_CALL),
      limit: Number(data.limit),
    });
    if (code === "property_not_found" || code === "team_not_found") {
      emit("stale");
    }
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="flex max-h-[90dvh] flex-col wrap-anywhere"
      :close-label="t('members.cancel')"
    >
      <DialogHeader>
        <DialogTitle>{{ t("teams.properties.addTitle") }}</DialogTitle>
        <DialogDescription>
          {{
            t(
              "teams.properties.addAccess",
              { count: team.memberCount - 1, team: team.name },
              team.memberCount - 1,
            )
          }}
        </DialogDescription>
      </DialogHeader>

      <p v-if="!candidates.length" class="text-sm text-fg-2">
        {{ t("teams.properties.noCandidates") }}
      </p>
      <ul
        v-else
        class="min-h-24 overflow-y-auto divide-y divide-line-soft border-y border-line-soft"
      >
        <li v-for="project in candidates" :key="project.id">
          <label
            :for="`${id}-${project.id}`"
            class="flex min-h-11 cursor-pointer items-center gap-3 px-1 py-2"
          >
            <Checkbox
              :id="`${id}-${project.id}`"
              :model-value="chosen.includes(project.id)"
              :disabled="full && !chosen.includes(project.id)"
              @update:model-value="toggle(project.id, $event)"
            />
            <span class="min-w-0 flex-1 text-sm">
              <span class="block text-fg">{{
                displayDomain(project.domain)
              }}</span>
              <span v-if="project.team" class="block text-[12.5px] text-fg-2">
                {{ t("teams.properties.inTeam", { team: project.team.name }) }}
              </span>
            </span>
          </label>
        </li>
      </ul>

      <p
        v-if="candidates.length > PROPERTIES_PER_CALL"
        class="text-[13px] text-fg-2"
      >
        {{
          t("teams.error.invalid_property_count", { max: PROPERTIES_PER_CALL })
        }}
      </p>

      <ul v-if="moved.length" class="space-y-1 text-sm text-fg" role="alert">
        <li v-for="project in moved" :key="project.id" class="flex gap-2">
          <Icon
            name="lucide:triangle-alert"
            class="mt-0.5 size-4 shrink-0 text-amber"
            aria-hidden="true"
          />
          <span>
            {{
              t("teams.properties.moveWarning", {
                domain: displayDomain(project.domain),
                team: project.team!.name,
              })
            }}
          </span>
        </li>
      </ul>

      <p v-if="error" class="text-sm text-destructive" role="alert">
        {{ error }}
      </p>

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
        <Button
          type="button"
          class="max-sm:h-11"
          :disabled="!picked.length"
          :loading="pending"
          @click="submit"
        >
          {{
            t(moved.length ? "teams.properties.move" : "teams.properties.add")
          }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
