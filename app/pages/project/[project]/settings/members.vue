<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
} from "~/composables/useProjectData";
import { apiError } from "~/utils/analytics-ui";
import {
  openInvitations,
  type Invitation,
  type Member,
  type OpenInvitation,
} from "~/utils/members";
import type {
  MemberRole,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

definePageMeta({ middleware: "auth", layout: "app", title: "members.title" });

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;

const projectList = await useProjectList();
const { role, ownerName, projectName } = useProjectCapabilities();

/* Teams off, or not a property of this person: the page does not exist. */
if (projectList.status.value === "success" && role.value === null) {
  throw createError({
    statusCode: 404,
    statusMessage: "Page not found",
    fatal: true,
  });
}

/* Read in the browser: dates and "days left" are the reader's. */
const members = useAsyncData(
  `members:${projectId}`,
  () => $fetch<{ role: ProjectRole; members: Member[] }>(`${base}/members`),
  { server: false, lazy: true },
);
/* The fresher of the two: the server just answered with it. */
const myRole = computed<ProjectRole>(
  () => members.data.value?.role ?? role.value ?? "viewer",
);
const isOwner = computed(() => myRole.value === "owner");
const invitations = useAsyncData(
  `invitations:${projectId}`,
  () =>
    isOwner.value
      ? $fetch<{ invitations: Invitation[] }>(`${base}/invitations`)
      : Promise.resolve({ invitations: [] as Invitation[] }),
  /* The role may only be known once the members have answered. */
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

/* A 404 after the page was reached means the access ended meanwhile. */
const revoked = computed(
  () =>
    members.error.value !== null &&
    members.error.value !== undefined &&
    apiError(members.error.value).status === 404,
);
/* Without a role to begin with (the project list did not load), that 404 is
   the missing page it would have been. */
const hadRole = role.value !== null;
watch(revoked, (gone) => {
  if (gone && !hadRole) {
    showError({ statusCode: 404, statusMessage: "Page not found" });
  }
});
const failed = computed(
  () => !revoked.value && members.status.value === "error",
);
const loading = computed(
  () => !revoked.value && !failed.value && !members.data.value,
);
const alone = computed(
  () => list.value.length === 1 && open.value.length === 0,
);

const property = computed(() => projectName.value ?? "");
const ownerEmail = computed(
  () => list.value.find((member) => member.role === "owner")?.email ?? "",
);
const nameOf = (member: Member) => member.name || member.email;

const heading = ref<HTMLElement | null>(null);
const refresh = () => Promise.all([members.refresh(), invitations.refresh()]);

/* A control that is disabled while its request runs, or a row that is gone,
   leaves the focus on the page. Back to where the person was, unless they have
   moved on meanwhile. */
async function keepFocus(selector: string, value: string) {
  await nextTick();
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const target = document.querySelector<HTMLElement>(
    `[${selector}="${CSS.escape(value)}"]`,
  );
  (target ?? heading.value)?.focus();
}

/* Role */
const savingCuid = ref<string | null>(null);

async function patchRole(member: Member, next: MemberRole) {
  savingCuid.value = member.cuid;
  try {
    await $fetch(`${base}/members/${encodeURIComponent(member.cuid!)}`, {
      method: "PATCH",
      body: { role: next },
    });
    return true;
  } catch {
    $toast.error(t("members.toast.failed"));
    return false;
  } finally {
    await members.refresh();
    savingCuid.value = null;
    await keepFocus("data-member-role", member.cuid!);
  }
}

async function changeRole(member: Member, next: MemberRole) {
  const previous = member.role as MemberRole;
  if (next === previous) return;
  if (!(await patchRole(member, next))) return;
  $toast.success(t("members.toast.role"), {
    action: {
      label: t("members.toast.undo"),
      onClick: () => void patchRole(member, previous),
    },
  });
}

/* Invite and resend */
type InviteResult = {
  email: string;
  link: string;
  mail: "sent" | "failed";
  expiresAt: string;
};
const inviteOpen = ref(false);
const inviteResult = ref<InviteResult | null>(null);
const busyCuid = ref<string | null>(null);

function openInvite() {
  inviteResult.value = null;
  inviteOpen.value = true;
}

async function resend(invitation: OpenInvitation) {
  busyCuid.value = invitation.cuid;
  /* The mail did not go out, so the link has to be passed on by hand. */
  let byHand: InviteResult | null = null;
  try {
    const answer = await $fetch<{
      invitation: { expiresAt: string };
      link: string;
      mail: "sent" | "failed";
    }>(`${base}/invitations`, {
      method: "POST",
      body: {
        email: invitation.email,
        role: invitation.role,
        locale: locale.value === "en" ? "en" : "de",
      },
    });
    if (answer.mail === "sent") {
      $toast.success(t("members.toast.resent"));
    } else {
      byHand = {
        email: invitation.email,
        link: answer.link,
        mail: answer.mail,
        expiresAt: answer.invitation.expiresAt,
      };
    }
  } catch (failure) {
    const { code, data } = apiError(failure);
    $toast.error(
      code === "invitation_limit"
        ? t("members.dialog.limit", { limit: Number(data.limit) })
        : code === "already_member"
          ? t("members.dialog.alreadyMember", { email: invitation.email })
          : t("members.dialog.failed"),
    );
  } finally {
    await refresh();
    busyCuid.value = null;
  }
  await keepFocus("data-invitation-resend", invitation.email);
  /* Opened last: the dialog hands the focus back to where it was. */
  if (byHand) {
    inviteResult.value = byHand;
    inviteOpen.value = true;
  }
}

async function withdraw(invitation: OpenInvitation) {
  busyCuid.value = invitation.cuid;
  try {
    await $fetch(`${base}/invitations/${encodeURIComponent(invitation.cuid)}`, {
      method: "DELETE",
    });
    $toast.success(t("members.toast.withdrawn"));
  } catch (failure) {
    $toast.error(
      t(
        apiError(failure).code === "invitation_used"
          ? "members.toast.used"
          : "members.toast.failed",
      ),
    );
  } finally {
    await refresh();
    busyCuid.value = null;
    /* A withdrawn row is gone, which leaves the heading. */
    await keepFocus("data-invitation-resend", invitation.email);
  }
}

/* Remove and leave */
const removing = ref<Member | null>(null);
const leaving = ref(false);
const pending = ref(false);
const dialogError = ref("");

const removeRows = computed(() => {
  const name = removing.value ? nameOf(removing.value) : "";
  return [
    { icon: "lucide:lock", text: t("members.removeDialog.access") },
    {
      icon: "lucide:key-round",
      text: t("members.removeDialog.keys", { name }),
    },
    { icon: "lucide:bot", text: t("members.removeDialog.agents", { name }) },
  ];
});
const leaveRows = computed(() => [
  { icon: "lucide:lock", text: t("members.leaveDialog.access") },
  { icon: "lucide:key-round", text: t("members.leaveDialog.keys") },
  { icon: "lucide:bot", text: t("members.leaveDialog.agents") },
  { icon: "lucide:mail", text: t("members.leaveDialog.back") },
]);

function askRemove(member: Member) {
  dialogError.value = "";
  askedFrom = member.cuid ?? undefined;
  removing.value = member;
}

/* The dialogs open from a menu item that is gone by the time they close, so
   the browser would drop the focus on the page. Back to the row's button. */
let askedFrom: string | undefined;
function backToRowButton(event: Event) {
  const button = askedFrom
    ? document.querySelector<HTMLElement>(
        `[data-member-actions="${CSS.escape(askedFrom)}"]`,
      )
    : null;
  if (!button) return;
  event.preventDefault();
  button.focus();
}

/* Hand over */
const transferring = ref<Member | null>(null);
const transferRows = computed(() => {
  const name = transferring.value ? nameOf(transferring.value) : "";
  return [
    {
      icon: "lucide:shield-check",
      text: t("members.transferDialog.rights", { name }),
    },
    {
      icon: "lucide:user-round",
      text: t("members.transferDialog.you", { name }),
    },
    {
      icon: "lucide:wallet",
      text: t("members.transferDialog.costs", { name }),
    },
    { icon: "lucide:plug", text: t("members.transferDialog.google", { name }) },
  ];
});

function askTransfer(member: Member) {
  dialogError.value = "";
  askedFrom = member.cuid ?? undefined;
  transferring.value = member;
}

/* The role changed: the list first, so the invitations (owner only) are not
   asked for by somebody who just stopped being the owner. */
async function refreshAfterTransfer() {
  await members.refresh();
  await Promise.all([
    invitations.refresh(),
    refreshNuxtData(PROJECTS_DATA_KEY),
  ]);
}

async function confirmTransfer() {
  const member = transferring.value;
  if (!member?.cuid) return;
  pending.value = true;
  dialogError.value = "";
  try {
    await $fetch(`${base}/transfer`, {
      method: "POST",
      body: { memberCuid: member.cuid },
    });
    transferring.value = null;
    $toast.success(t("members.transferDialog.done", { name: nameOf(member) }));
    await refreshAfterTransfer();
    await nextTick();
    heading.value?.focus();
  } catch (failure) {
    const { status } = apiError(failure);
    if (status === 404 || status === 409 || status === 403) {
      transferring.value = null;
      $toast.error(t("members.transferDialog.changed"));
      await refreshAfterTransfer();
    } else {
      dialogError.value = t("members.toast.failed");
    }
  } finally {
    pending.value = false;
  }
}

function askLeave() {
  dialogError.value = "";
  leaving.value = true;
}

async function confirmRemove() {
  const member = removing.value;
  if (!member?.cuid) return;
  pending.value = true;
  dialogError.value = "";
  try {
    await $fetch(`${base}/members/${encodeURIComponent(member.cuid)}`, {
      method: "DELETE",
    });
    removing.value = null;
    $toast.success(t("members.toast.removed", { name: nameOf(member) }));
    await refresh();
    /* The row that had the focus is gone. */
    await nextTick();
    heading.value?.focus();
  } catch (failure) {
    if (apiError(failure).status === 404) {
      removing.value = null;
      await refresh();
    } else {
      dialogError.value = t("members.toast.failed");
    }
  } finally {
    pending.value = false;
  }
}

async function confirmLeave() {
  pending.value = true;
  dialogError.value = "";
  try {
    await $fetch(`${base}/leave`, { method: "POST" });
    const name = property.value;
    leaving.value = false;
    $toast.success(t("members.toast.left", { property: name }));
    await navigateTo(localePath("/dashboard"));
    await refreshNuxtData(PROJECTS_DATA_KEY);
  } catch {
    dialogError.value = t("members.toast.failed");
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <div class="space-y-6" data-settings-members>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2
        ref="heading"
        tabindex="-1"
        class="font-serif text-[23px] leading-tight font-normal text-fg"
      >
        {{ t("members.title") }}
      </h2>
      <template v-if="!revoked">
        <RhButton v-if="isOwner" class="max-sm:h-11" @click="openInvite">
          <Icon name="lucide:user-plus" class="size-4" aria-hidden="true" />
          {{ t("members.invite") }}
        </RhButton>
        <RhButton
          v-else
          variant="secondary"
          class="max-sm:h-11"
          @click="askLeave"
        >
          {{ t("members.leave") }}
        </RhButton>
      </template>
    </div>

    <RhCard v-if="revoked" role="alert">
      <p class="text-[15px] text-fg">{{ t("members.revoked") }}</p>
      <RhButton class="mt-4" :to="localePath('/dashboard')">
        {{ t("members.toProperties") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="failed" role="alert">
      <p class="text-[15px] text-fg">{{ t("members.loadFailed") }}</p>
      <RhButton class="mt-4" variant="secondary" @click="refresh">
        {{ t("members.retry") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="loading">
      <div role="status" data-members-loading>
        <span class="sr-only">{{ t("members.loading") }}</span>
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
      class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_230px]"
    >
      <div class="min-w-0 space-y-5">
        <RhCard>
          <AppMemberRows
            :members="list"
            :my-role="myRole"
            :saving-cuid="savingCuid"
            @role="changeRole"
            @remove="askRemove"
            @transfer="askTransfer"
          />
          <p v-if="alone" class="pt-3 text-sm text-fg-2">
            {{ t("members.empty") }}
          </p>
        </RhCard>

        <AppProjectMailsCard
          v-if="isOwner && ownerEmail"
          :project-id="projectId"
          :property="property"
          :email="ownerEmail"
        />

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
              class="cursor-pointer text-blue-ink underline"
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

        <p v-if="ownerName" class="text-[13px] text-fg-2" data-quota-owner>
          {{ t("members.quota", { owner: ownerName }) }}
        </p>
      </div>

      <RhCard :title="t('members.rolesTitle')">
        <dl class="mt-3 space-y-3 text-[13px]">
          <div
            v-for="item in ['owner', 'editor', 'viewer'] as const"
            :key="item"
          >
            <dt class="font-medium text-fg">{{ t(`access.role.${item}`) }}</dt>
            <dd class="mt-0.5 text-fg-2">
              {{ t(`members.rolesText.${item}`) }}
            </dd>
          </div>
        </dl>
      </RhCard>
    </div>

    <AppMemberInviteDialog
      v-if="isOwner"
      v-model:open="inviteOpen"
      :project-id="projectId"
      :result="inviteResult"
      @invited="refresh"
    />

    <AppMemberRemoveDialog
      :open="removing !== null"
      :title="
        t('members.removeDialog.title', {
          name: removing ? nameOf(removing) : '',
          property,
        })
      "
      :lead="t('members.removeDialog.lead')"
      :rows="removeRows"
      :confirm-label="
        t('members.removeDialog.confirm', {
          name: removing ? nameOf(removing) : '',
        })
      "
      :pending="pending"
      :error="dialogError"
      @update:open="!$event && (removing = null)"
      @confirm="confirmRemove"
      @closed="backToRowButton"
    />

    <AppMemberRemoveDialog
      :open="transferring !== null"
      :title="
        t('members.transferDialog.title', {
          name: transferring ? nameOf(transferring) : '',
        })
      "
      :lead="
        t('members.transferDialog.lead', {
          name: transferring ? nameOf(transferring) : '',
          property,
        })
      "
      :rows="transferRows"
      :confirm-label="t('members.transferDialog.confirm')"
      confirm-variant="default"
      :pending="pending"
      :error="dialogError"
      @update:open="!$event && (transferring = null)"
      @closed="backToRowButton"
      @confirm="confirmTransfer"
    />

    <AppMemberRemoveDialog
      :open="leaving"
      :title="t('members.leaveDialog.title', { property })"
      :lead="t('members.leaveDialog.lead')"
      :rows="leaveRows"
      :confirm-label="t('members.leaveDialog.confirm')"
      :pending="pending"
      :error="dialogError"
      @update:open="leaving = $event"
      @confirm="confirmLeave"
    />
  </div>
</template>
