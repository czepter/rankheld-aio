<script setup lang="ts">
import { useMemberActions } from "~/composables/useMemberActions";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
} from "~/composables/useProjectData";
import { useTeams } from "~/composables/useTeams";
import { apiError } from "~/utils/analytics-ui";
import { openInvitations, type Invitation, type Member } from "~/utils/members";
import { displayDomain } from "~/utils/prototype-format";
import {
  TEAM_NAME_MAX,
  teamErrorKey,
  type TeamDetail,
  type TeamProperty,
} from "~/utils/teams";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

/*
 * One team: who is in it, which properties it has. The owner manages it;
 * everyone else reads it and can leave.
 */
definePageMeta({ middleware: "auth", layout: "app", title: "teams.title" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const nuxtApp = useNuxtApp();
const { $toast } = nuxtApp;
const teamCuid = route.params.team as string;
const base = `/api/teams/${encodeURIComponent(teamCuid)}`;
const id = useId();

const teamList = useTeams();
const { enabled, selected, status: teamsStatus } = teamList;
await teamList.ready;
if (teamsStatus.value === "success" && !enabled.value) {
  throw createError({
    statusCode: 404,
    statusMessage: "Page not found",
    fatal: true,
  });
}
const projectList = await useProjectList();

/* Read in the browser: dates and "days left" are the reader's. */
const detail = useAsyncData(
  `team:${teamCuid}`,
  () => $fetch<{ team: TeamDetail }>(base),
  { server: false, lazy: true },
);
const members = useAsyncData(
  `team-members:${teamCuid}`,
  () => $fetch<{ role: ProjectRole; members: Member[] }>(`${base}/members`),
  { server: false, lazy: true },
);
const team = computed(() => detail.data.value?.team ?? null);
const myRole = computed<ProjectRole>(
  () => members.data.value?.role ?? team.value?.role ?? "viewer",
);
const isOwner = computed(() => myRole.value === "owner");
const invitations = useAsyncData(
  `team-invitations:${teamCuid}`,
  () =>
    isOwner.value
      ? $fetch<{ invitations: Invitation[] }>(`${base}/invitations`)
      : Promise.resolve({ invitations: [] as Invitation[] }),
  /* The role is only known once the team has answered. */
  { server: false, lazy: true, watch: [isOwner] },
);
const list = computed(() => members.data.value?.members ?? []);
const open = computed(() =>
  openInvitations(
    invitations.data.value?.invitations ?? [],
    list.value,
    new Date(),
  ),
);

/* 404 is one answer for "gone", "removed" and "never yours". */
const gone = computed(() =>
  [detail.error.value, members.error.value].some(
    (error) => !!error && apiError(error).status === 404,
  ),
);
const failed = computed(
  () =>
    !gone.value &&
    (detail.status.value === "error" || members.status.value === "error"),
);
const loading = computed(
  () => !gone.value && !failed.value && (!team.value || !members.data.value),
);

const teamName = computed(() => team.value?.name ?? "");
const properties = computed(() => team.value?.properties ?? []);
const nameOf = (member: Member) => member.name || member.email;

const heading = ref<HTMLElement | null>(null);
const propertiesHeading = ref<HTMLElement | null>(null);

/* Counts and names are also in the switcher and the property list. */
const refreshAll = () =>
  Promise.all([
    detail.refresh(),
    members.refresh(),
    invitations.refresh(),
    teamList.refresh(),
    refreshNuxtData(PROJECTS_DATA_KEY),
  ]);
/* The sidebar may show what was true when the app was opened. */
onMounted(() => void teamList.refresh());
watch(gone, (now) => {
  if (now) void teamList.refresh();
});

const {
  savingCuid,
  changeRole,
  busyCuid,
  resend,
  withdraw,
  inviteOpen,
  inviteResult,
  openInvite,
} = useMemberActions({
  base,
  refreshMembers: () => members.refresh(),
  refresh: () =>
    Promise.all([detail.refresh(), members.refresh(), invitations.refresh()]),
  heading,
});

/* One question open at a time. */
type Question =
  | { kind: "member"; member: Member }
  | { kind: "property"; property: TeamProperty }
  | { kind: "leave" }
  | { kind: "delete" };
const question = ref<Question | null>(null);
const pending = ref(false);
const dialogError = ref("");
/* The control the question came from, to hand the focus back. */
let askedFrom = "";

function ask(next: Question, from: string) {
  dialogError.value = "";
  askedFrom = from;
  question.value = next;
}

/* The menu item that opened the question is gone when it closes. */
function backToTrigger(event: Event) {
  const button = askedFrom
    ? document.querySelector<HTMLElement>(askedFrom)
    : null;
  if (!button) return;
  event.preventDefault();
  button.focus();
}

const dialog = computed(() => {
  const current = question.value;
  const name = teamName.value;
  if (!current) return { title: "", rows: [], confirm: "" };
  switch (current.kind) {
    case "member": {
      const person = nameOf(current.member);
      return {
        title: t("teams.removeMember.title", { name: person, team: name }),
        confirm: t("teams.removeMember.confirm", { name: person }),
        rows: [
          { icon: "lucide:lock", text: t("teams.removeMember.access") },
          {
            icon: "lucide:key-round",
            text: t("teams.removeMember.keys", { name: person }),
          },
        ],
      };
    }
    case "property": {
      const domain = displayDomain(current.property.domain);
      return {
        title: t("teams.properties.removeTitle", { domain, team: name }),
        confirm: t("teams.properties.remove"),
        rows: [
          { icon: "lucide:lock", text: t("teams.properties.removeAccess") },
          { icon: "lucide:user-round", text: t("teams.properties.keepDirect") },
        ],
      };
    }
    case "leave":
      return {
        title: t("teams.leave.title", { team: name }),
        confirm: t("teams.leave.confirm"),
        rows: [
          { icon: "lucide:lock", text: t("teams.leave.access") },
          { icon: "lucide:key-round", text: t("teams.leave.keys") },
          { icon: "lucide:mail", text: t("teams.leave.back") },
        ],
      };
    default:
      return {
        title: t("teams.delete.title", { team: name }),
        confirm: t("teams.delete.confirm"),
        rows: [
          { icon: "lucide:lock", text: t("teams.delete.access") },
          { icon: "lucide:globe", text: t("teams.delete.properties") },
          { icon: "lucide:mail", text: t("teams.delete.invitations") },
        ],
      };
  }
});

const errorText = (failure: unknown) => {
  const { code, data } = apiError(failure);
  return t(teamErrorKey(code), {
    max: Number(data.max ?? TEAM_NAME_MAX),
    limit: Number(data.limit),
  });
};

/* The team is over for this person: out of the page, nothing left chosen. */
async function leaveBehind(message: string) {
  question.value = null;
  if (selected.value?.cuid === teamCuid) teamList.select(null);
  $toast.success(message);
  /* The button that was pressed goes with the page. */
  nuxtApp.hooks.hookOnce("page:finish", async () => {
    await nextTick();
    const title = document.querySelector<HTMLElement>("main h1");
    if (!title) return;
    title.tabIndex = -1;
    title.focus();
  });
  await navigateTo(localePath("/dashboard"));
  await Promise.all([teamList.refresh(), refreshNuxtData(PROJECTS_DATA_KEY)]);
}

async function confirm() {
  const current = question.value;
  if (!current || pending.value) return;
  pending.value = true;
  dialogError.value = "";
  const name = teamName.value;
  try {
    if (current.kind === "leave") {
      await $fetch(`${base}/leave`, { method: "POST" });
      await leaveBehind(t("teams.leave.done", { team: name }));
      return;
    }
    if (current.kind === "delete") {
      await $fetch(base, { method: "DELETE" });
      await leaveBehind(t("teams.delete.done", { team: name }));
      return;
    }
    if (current.kind === "member") {
      await $fetch(
        `${base}/members/${encodeURIComponent(current.member.cuid!)}`,
        { method: "DELETE" },
      );
      $toast.success(
        t("teams.removeMember.done", {
          name: nameOf(current.member),
          team: name,
        }),
      );
    } else {
      await $fetch(`${base}/properties/remove`, {
        method: "POST",
        body: { projectCuids: [current.property.cuid] },
      });
      $toast.success(
        t("teams.properties.removed", {
          domain: displayDomain(current.property.domain),
          team: name,
        }),
      );
    }
    question.value = null;
    await refreshAll();
    /* The row that had the focus is gone. */
    await nextTick();
    (current.kind === "member" ? heading : propertiesHeading).value?.focus();
  } catch (failure) {
    if (apiError(failure).status === 404) {
      /* Somebody was faster: show what is true now. */
      question.value = null;
      $toast.error(errorText(failure));
      await refreshAll();
      /* What the question was about may be gone, and the whole team with it. */
      await nextTick();
      const active = document.activeElement;
      if (!active || active === document.body) heading.value?.focus();
    } else {
      dialogError.value = errorText(failure);
    }
  } finally {
    pending.value = false;
  }
}

/* Properties */
const addOpen = ref(false);
useReturnFocus(addOpen);
const candidates = computed(() =>
  (projectList.data.value?.projects ?? [])
    .filter(
      (project) => project.role === "owner" && project.team?.cuid !== teamCuid,
    )
    .sort((a, b) =>
      displayDomain(a.domain).localeCompare(displayDomain(b.domain), "de"),
    ),
);

async function openAdd() {
  /* Which team each property is in decides what the dialog warns about. */
  await projectList.refresh();
  addOpen.value = true;
}

async function added(count: number) {
  $toast.success(t("teams.properties.added", { count }, count));
  await refreshAll();
}

/* Rename */
const newName = ref("");
const nameError = ref("");
const renaming = ref(false);
watch(teamName, (value) => (newName.value = value), { immediate: true });

async function rename() {
  const value = newName.value.trim();
  if (renaming.value || value === teamName.value) return;
  if (!value || value.length > TEAM_NAME_MAX) {
    nameError.value = t("teams.error.invalid_team_name", {
      max: TEAM_NAME_MAX,
    });
    return;
  }
  renaming.value = true;
  nameError.value = "";
  try {
    await $fetch(base, { method: "PATCH", body: { name: value } });
    $toast.success(t("teams.renamed"));
  } catch (failure) {
    nameError.value = errorText(failure);
  } finally {
    await refreshAll();
    renaming.value = false;
  }
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14 max-sm:px-4" data-team-page>
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1
        ref="heading"
        tabindex="-1"
        class="min-w-0 font-serif text-[31px] leading-[1.15] font-normal tracking-[-0.015em] wrap-anywhere text-fg"
      >
        {{ teamName || t("teams.title") }}
      </h1>
      <template v-if="!gone && !loading && !failed">
        <RhButton v-if="isOwner" class="max-sm:h-11" @click="openInvite">
          <Icon name="lucide:user-plus" class="size-4" aria-hidden="true" />
          {{ t("members.invite") }}
        </RhButton>
        <RhButton
          v-else
          variant="secondary"
          class="max-sm:h-11"
          data-team-leave
          @click="ask({ kind: 'leave' }, '[data-team-leave]')"
        >
          {{ t("teams.leave.confirm") }}
        </RhButton>
      </template>
    </header>

    <RhCard v-if="gone" class="mt-[30px]" role="alert">
      <p class="text-[15px] text-fg">{{ t("teams.gone") }}</p>
      <RhButton class="mt-4 max-sm:h-11" :to="localePath('/dashboard')">
        {{ t("members.toProperties") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="failed" class="mt-[30px]" role="alert">
      <p class="text-[15px] text-fg">{{ t("teams.loadFailed") }}</p>
      <RhButton
        class="mt-4 max-sm:h-11"
        variant="secondary"
        @click="refreshAll"
      >
        {{ t("members.retry") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="loading" class="mt-[30px]">
      <div role="status" data-team-loading>
        <span class="sr-only">{{ t("teams.loading") }}</span>
        <div
          v-for="row in 3"
          :key="row"
          class="flex items-center gap-3 py-3"
          aria-hidden="true"
        >
          <span class="size-8 animate-pulse rounded-full bg-raised" />
          <span class="h-3.5 w-48 animate-pulse rounded bg-raised" />
        </div>
      </div>
    </RhCard>

    <div
      v-else
      class="mt-[30px] grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_230px]"
    >
      <div class="min-w-0 space-y-5">
        <RhCard :title="t('members.title')">
          <AppMemberRows
            :members="list"
            :my-role="myRole"
            :saving-cuid="savingCuid"
            :transferable="false"
            :leave-label="t('teams.leave.item')"
            :owner-stays="t('teams.leave.ownerStays')"
            @role="changeRole"
            @remove="
              (member: Member) =>
                ask(
                  { kind: 'member', member },
                  `[data-member-actions='${member.cuid}']`,
                )
            "
          />
          <p
            v-if="list.length === 1 && !open.length"
            class="pt-3 text-sm text-fg-2"
          >
            {{ t("members.empty") }}
          </p>
        </RhCard>

        <RhCard
          v-if="
            isOwner && (open.length || invitations.status.value === 'error')
          "
          :title="t('members.invitations')"
        >
          <p
            v-if="invitations.status.value === 'error'"
            class="mt-3 text-sm text-fg-2"
            role="alert"
          >
            {{ t("members.invitationsFailed") }}
            <button
              type="button"
              class="cursor-pointer text-blue-ink underline max-sm:min-h-11"
              @click="invitations.refresh()"
            >
              {{ t("members.retry") }}
            </button>
          </p>
          <AppInvitationRows
            v-else
            :invitations="open"
            :busy-cuid="busyCuid"
            @resend="resend"
            @withdraw="withdraw"
          />
        </RhCard>

        <RhCard>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2
              ref="propertiesHeading"
              tabindex="-1"
              class="text-[15px] font-medium text-fg"
            >
              {{ t("nav.groups.properties") }}
            </h2>
            <RhButton
              v-if="isOwner"
              variant="secondary"
              class="max-sm:h-11"
              @click="openAdd"
            >
              <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
              {{ t("teams.properties.addTitle") }}
            </RhButton>
          </div>
          <p v-if="!properties.length" class="pt-3 text-sm text-fg-2">
            {{ t("teams.emptyList", { team: teamName }) }}
          </p>
          <ul
            v-else
            class="mt-2 divide-y divide-line-soft"
            data-team-properties
          >
            <li
              v-for="property in properties"
              :key="property.cuid"
              class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
            >
              <NuxtLink
                :to="localePath(`/project/${property.cuid}`)"
                class="flex min-h-9 min-w-0 flex-1 basis-56 items-center gap-2.5 text-[14.5px] wrap-anywhere text-fg no-underline hover:underline max-sm:min-h-11"
              >
                <Icon
                  name="lucide:globe"
                  class="size-4 shrink-0 text-fg-3"
                  aria-hidden="true"
                />
                <span class="min-w-0">{{
                  displayDomain(property.domain)
                }}</span>
              </NuxtLink>
              <RhButton
                v-if="isOwner"
                variant="secondary"
                class="max-sm:h-11"
                :data-team-property="property.cuid"
                :aria-label="
                  t('teams.properties.removeFor', {
                    domain: displayDomain(property.domain),
                  })
                "
                @click="
                  ask(
                    { kind: 'property', property },
                    `[data-team-property='${property.cuid}']`,
                  )
                "
              >
                {{ t("teams.properties.remove") }}
              </RhButton>
            </li>
          </ul>
        </RhCard>

        <RhCard v-if="isOwner" :title="t('teams.settings')">
          <form class="mt-3 space-y-1.5" novalidate @submit.prevent="rename">
            <label :for="`${id}-name`" class="block text-sm text-fg">
              {{ t("teams.name") }}
            </label>
            <div class="flex flex-wrap gap-2">
              <Input
                :id="`${id}-name`"
                v-model="newName"
                class="max-w-[340px] min-w-0 flex-1 max-sm:h-11"
                autocomplete="off"
                :maxlength="TEAM_NAME_MAX"
                :readonly="renaming"
                :aria-invalid="nameError ? 'true' : undefined"
                :aria-describedby="nameError ? `${id}-name-error` : undefined"
              />
              <Button
                type="submit"
                variant="outline"
                class="max-sm:h-11"
                :aria-disabled="renaming || undefined"
              >
                {{ t("teams.rename") }}
              </Button>
            </div>
            <p
              v-if="nameError"
              :id="`${id}-name-error`"
              class="text-sm text-destructive"
              role="alert"
            >
              {{ nameError }}
            </p>
          </form>
          <div class="mt-5 border-t border-line-soft pt-4">
            <Button
              type="button"
              variant="outline"
              class="text-destructive max-sm:h-11"
              data-team-delete
              @click="ask({ kind: 'delete' }, '[data-team-delete]')"
            >
              {{ t("teams.delete.confirm") }}
            </Button>
          </div>
        </RhCard>

        <p v-if="!isOwner && team" class="text-[13px] text-fg-2">
          {{ t("members.quota", { owner: team.ownerName }) }}
        </p>
      </div>

      <RhCard :title="t('members.rolesTitle')">
        <dl class="mt-3 space-y-3 text-[13px]">
          <div
            v-for="item in ['owner', 'editor', 'viewer'] as const"
            :key="item"
          >
            <dt class="font-medium text-fg">{{ t(`access.role.${item}`) }}</dt>
            <dd class="mt-0.5 text-fg-2">{{ t(`teams.rolesText.${item}`) }}</dd>
          </div>
        </dl>
      </RhCard>
    </div>

    <AppMemberInviteDialog
      v-if="isOwner"
      v-model:open="inviteOpen"
      :endpoint="base"
      roles-key="teams.rolesText"
      :result="inviteResult"
      @invited="(detail.refresh(), invitations.refresh())"
    />

    <AppTeamPropertyDialog
      v-if="isOwner && team"
      v-model:open="addOpen"
      :team="team"
      :candidates="candidates"
      @added="added"
      @stale="refreshAll"
    />

    <AppMemberRemoveDialog
      :open="question !== null"
      :title="dialog.title"
      :lead="t('members.removeDialog.lead')"
      :rows="dialog.rows"
      :confirm-label="dialog.confirm"
      :pending="pending"
      :error="dialogError"
      @update:open="!$event && (question = null)"
      @confirm="confirm"
      @closed="backToTrigger"
    />
  </div>
</template>
