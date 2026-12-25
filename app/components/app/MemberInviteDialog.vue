<script setup lang="ts">
import { apiError } from "~/utils/analytics-ui";
import { looksLikeEmail, type Invitation } from "~/utils/members";
import { teamErrorKey } from "~/utils/teams";
import type { MemberRole } from "~~/shared/utils/project-capabilities";

export type InviteResult = {
  email: string;
  link: string;
  mail: "sent" | "failed";
  expiresAt: string;
};

/*
 * Invites one address. The answer carries the link exactly once, so it is shown
 * here and nowhere else.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    /** The API of the property or the team invited into. */
    endpoint: string;
    /** Where the two roles are explained. */
    rolesKey?: string;
    /** Opens on a result, e.g. a resend whose mail failed. */
    result?: InviteResult | null;
  }>(),
  { rolesKey: "members.rolesText", result: null },
);
const emit = defineEmits<{
  "update:open": [value: boolean];
  invited: [];
}>();

const { t, locale } = useI18n();
const id = useId();

const email = ref("");
/* The least a person can be given is preselected. */
const role = ref<MemberRole>("viewer");
const emailError = ref("");
const error = ref("");
const pending = ref(false);
const sent = ref<InviteResult | null>(null);
const copied = ref(false);
const copyError = ref("");
/* The open invitation to the typed address. Inviting it again replaces its
   link and role, so that takes a second, named step. */
const existing = ref<Invitation | null>(null);
watch(email, () => {
  existing.value = null;
});

function reset() {
  email.value = "";
  role.value = "viewer";
  emailError.value = "";
  error.value = "";
  sent.value = null;
  copied.value = false;
  copyError.value = "";
  existing.value = null;
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    reset();
    sent.value = props.result ?? null;
  },
  { immediate: true },
);

const until = computed(() =>
  sent.value
    ? new Intl.DateTimeFormat(locale.value, {
        day: "numeric",
        month: "long",
      }).format(new Date(sent.value.expiresAt))
    : "",
);

async function submit(replace = false) {
  if (pending.value || (replace && !existing.value)) return;
  let address = email.value.trim().toLowerCase();
  emailError.value = looksLikeEmail(address)
    ? ""
    : t("members.dialog.emailInvalid");
  if (emailError.value) return;

  pending.value = true;
  error.value = "";
  const url = `${props.endpoint}/invitations`;
  try {
    if (!replace) {
      /* Asked now: the list behind the dialog may be missing or old. */
      const { invitations } = await $fetch<{ invitations: Invitation[] }>(url);
      existing.value =
        invitations.find(
          (item) =>
            item.status === "pending" && item.email.toLowerCase() === address,
        ) ?? null;
      if (existing.value) return;
    }
    /* A resend goes to the address that was checked, never to what the field
       holds now. */
    if (replace && existing.value) {
      address = existing.value.email.toLowerCase();
    }
    const answer = await $fetch<{
      invitation: { expiresAt: string };
      link: string;
      mail: "sent" | "failed";
    }>(url, {
      method: "POST",
      body: {
        email: address,
        role: role.value,
        locale: locale.value === "en" ? "en" : "de",
      },
    });
    sent.value = {
      email: address,
      link: answer.link,
      mail: answer.mail,
      expiresAt: answer.invitation.expiresAt,
    };
    emit("invited");
  } catch (failure) {
    const { code, data } = apiError(failure);
    if (code === "already_member") {
      error.value = t("members.dialog.alreadyMember", { email: address });
    } else if (code === "invitation_limit") {
      error.value = t("members.dialog.limit", { limit: Number(data.limit) });
    } else if (code === "team_not_found" || code === "forbidden_role") {
      error.value = t(teamErrorKey(code));
    } else {
      error.value = t("members.dialog.failed");
    }
  } finally {
    pending.value = false;
  }
}

async function copy() {
  if (!sent.value) return;
  try {
    await navigator.clipboard.writeText(sent.value.link);
    copied.value = true;
    copyError.value = "";
  } catch {
    copyError.value = t("members.dialog.copyFailed");
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="max-h-[90dvh] overflow-y-auto wrap-anywhere"
      :close-label="t('members.cancel')"
    >
      <template v-if="!sent">
        <DialogHeader>
          <DialogTitle>{{ t("members.dialog.title") }}</DialogTitle>
          <DialogDescription class="sr-only">
            {{ t("members.dialog.emailHint") }}
          </DialogDescription>
        </DialogHeader>

        <form class="space-y-4" novalidate @submit.prevent="submit()">
          <div class="space-y-1.5">
            <label :for="`${id}-email`" class="block text-sm text-fg">
              {{ t("members.dialog.email") }}
            </label>
            <Input
              :id="`${id}-email`"
              v-model="email"
              type="email"
              class="max-sm:h-11"
              autocomplete="off"
              :readonly="pending"
              :aria-invalid="emailError || existing ? 'true' : undefined"
              :aria-describedby="
                emailError
                  ? `${id}-email-error`
                  : existing
                    ? `${id}-email-open`
                    : `${id}-email-hint`
              "
            />
            <p
              v-if="emailError"
              :id="`${id}-email-error`"
              class="text-sm text-destructive"
              role="alert"
            >
              {{ emailError }}
            </p>
            <div
              v-else-if="existing"
              :id="`${id}-email-open`"
              class="text-sm text-destructive"
              role="alert"
              data-open-invitation
            >
              <p>
                {{ t("members.dialog.openExists") }}
                {{ t("members.dialog.openReplaces") }}
                <template v-if="existing.role !== role">
                  {{
                    t("members.dialog.openRoleChange", {
                      from: t(`access.role.${existing.role}`),
                      to: t(`access.role.${role}`),
                    })
                  }}
                </template>
              </p>
              <button
                type="button"
                class="rh-link cursor-pointer"
                :disabled="pending"
                @click="submit(true)"
              >
                {{ t("members.resend") }}
              </button>
            </div>
            <p v-else :id="`${id}-email-hint`" class="text-[13px] text-fg-2">
              {{ t("members.dialog.emailHint") }}
            </p>
          </div>

          <fieldset class="space-y-2">
            <legend class="mb-1.5 text-sm text-fg">
              {{ t("members.dialog.role") }}
            </legend>
            <label
              v-for="option in ['viewer', 'editor'] as const"
              :key="option"
              class="flex cursor-pointer items-start gap-3 rounded-lg border p-3"
              :class="role === option ? 'border-blue' : 'border-line'"
            >
              <input
                v-model="role"
                type="radio"
                :name="`${id}-role`"
                class="mt-1"
                :value="option"
              />
              <span class="min-w-0">
                <span class="block text-sm font-medium text-fg">
                  {{ t(`access.role.${option}`) }}
                </span>
                <span class="mt-0.5 block text-[13px] text-fg-2">
                  {{ t(`${rolesKey}.${option}`) }}
                </span>
              </span>
            </label>
          </fieldset>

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
            <Button type="submit" class="max-sm:h-11" :loading="pending">
              {{ t("members.dialog.send") }}
            </Button>
          </DialogFooter>
        </form>
      </template>

      <template v-else>
        <DialogHeader>
          <DialogTitle>
            {{
              t(
                sent.mail === "sent"
                  ? "members.dialog.sentTitle"
                  : "members.dialog.linkTitle",
              )
            }}
          </DialogTitle>
          <DialogDescription>
            {{
              sent.mail === "sent"
                ? t("members.dialog.sentText", {
                    email: sent.email,
                    date: until,
                  })
                : t("members.dialog.mailFailed", { email: sent.email })
            }}
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-1.5">
          <label :for="`${id}-link`" class="block text-sm text-fg">
            {{ t("members.dialog.link") }}
          </label>
          <div class="flex gap-2">
            <Input
              :id="`${id}-link`"
              :model-value="sent.link"
              readonly
              class="min-w-0 flex-1 font-mono text-[13px] max-sm:h-11"
            />
            <Button
              type="button"
              variant="outline"
              class="max-sm:h-11"
              @click="copy"
            >
              {{ t(copied ? "members.dialog.copied" : "members.dialog.copy") }}
            </Button>
          </div>
          <p class="sr-only" role="status">
            {{ copied ? t("members.dialog.copiedStatus") : "" }}
          </p>
          <p v-if="copyError" class="text-sm text-destructive" role="alert">
            {{ copyError }}
          </p>
          <p class="text-[13px] text-fg-2">
            {{ t("members.dialog.linkOnce") }}
          </p>
          <p v-if="sent.mail === 'failed'" class="text-[13px] text-fg-2">
            {{
              t("members.dialog.linkRule", { date: until, email: sent.email })
            }}
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            class="max-sm:h-11"
            @click="reset"
          >
            {{ t("members.dialog.another") }}
          </Button>
          <Button
            type="button"
            class="max-sm:h-11"
            @click="emit('update:open', false)"
          >
            {{ t("members.dialog.done") }}
          </Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
