<script setup lang="ts">
import { PROJECTS_DATA_KEY } from "~/composables/useProjectData";
import { TEAMS_DATA_KEY } from "~/composables/useTeams";
import { apiError } from "~/utils/analytics-ui";
import { authErrorKey } from "~/utils/auth-error";
import { maskInvitedEmail } from "~~/shared/utils/mask-invited-email";
import { INVITATION_REQUIRED } from "~~/shared/utils/registration";

/*
 * Accepting an invitation (RANKH-81). Public: the token in the path is the
 * credential for the preview, accepting needs a session with the invited
 * address. While teams are off the page does not exist.
 */
definePageMeta({ title: "invite.pageTitle", layout: "auth" });

/* A team invitation carries `teamName` where a property one carries
   `projectName`. */
type Preview = { kind?: "project" | "team" } & (
  | {
      status: "pending";
      projectName?: string;
      teamName?: string;
      role: "editor" | "viewer";
      email: string;
      accountExists: boolean;
    }
  | { status: "used" | "revoked" | "expired" }
);

type View =
  | "checking"
  | "invalid"
  | "failed"
  | "signIn"
  | "signUp"
  | "closed"
  | "confirm"
  | "mismatch"
  | "verify"
  | "member"
  | "acceptFailed";

const GONE = new Set([
  "invitation_used",
  "invitation_revoked",
  "invitation_expired",
  "invitation_not_found",
]);

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const { client, signIn, signUp, signOut } = useAuth();
const token = route.params.token as string;
const invitePath = localePath(`/invite/${encodeURIComponent(token)}`);
const id = useId();

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;
const preview = await useAsyncData(`invitation:${token}`, () =>
  $fetch<Preview>(
    `/api/invitations/${encodeURIComponent(token)}`,
    fetchOptions,
  ),
);
const previewError = computed(() =>
  preview.error.value ? apiError(preview.error.value) : null,
);
/* A 404 without a code is the switch, not an unknown token. Not `fatal`: Nitro
   prints the URL of a fatal error to the console, and this one holds the
   token. */
if (previewError.value?.status === 404 && previewError.value.code === null) {
  throw createError({
    statusCode: 404,
    statusMessage: "Page not found",
  });
}

const invitation = computed(() => {
  const data = preview.data.value;
  return data?.status === "pending" ? data : null;
});
const isTeam = computed(() => preview.data.value?.kind === "team");
/* The team or the property the link is about. */
const subject = computed(
  () => invitation.value?.projectName ?? invitation.value?.teamName ?? "",
);
const { choose } = useTeamChoice();

/* While accounts need an account invitation, this link cannot create one. If
   that cannot be read, the form shows and the server decides. */
const registration = await useAsyncData("registration", () =>
  $fetch<{ inviteRequired: boolean }>("/api/registration", fetchOptions).catch(
    () => ({ inviteRequired: false }),
  ),
);
const signUpRefused = ref(false);

/* Undefined while it is being read, which happens in the browser only. */
const me = ref<{ email: string } | null | undefined>(undefined);
async function readSession() {
  try {
    const { data } = await client.getSession();
    me.value = data?.user ? { email: data.user.email } : null;
  } catch {
    me.value = null;
  }
}
onMounted(readSession);

/* What the person's own actions led to. */
const step = ref<"verify" | "member" | "acceptFailed" | null>(null);
const gone = ref(false);
const invitedMasked = ref<string | null>(null);
const hasAccount = ref(false);
/* Where "you are a member already" leads. */
const memberPath = ref<string | null>(null);

const view = computed<View>(() => {
  if (step.value) return step.value;
  if (previewError.value && previewError.value.status !== 404) return "failed";
  if (gone.value || !invitation.value) return "invalid";
  if (me.value === undefined) return "checking";
  if (me.value === null) {
    if (invitation.value.accountExists || hasAccount.value) return "signIn";
    return signUpRefused.value || registration.data.value?.inviteRequired
      ? "closed"
      : "signUp";
  }
  return invitedMasked.value ||
    me.value.email.toLowerCase() !== invitation.value.email
    ? "mismatch"
    : "confirm";
});

const heading = computed(() => {
  switch (view.value) {
    case "invalid":
      return t("invite.invalidTitle");
    case "failed":
    case "acceptFailed":
      return t("invite.failedTitle");
    case "mismatch":
      return t("invite.mismatchTitle");
    case "verify":
      return t("invite.verifyTitle");
    case "member":
      return t("invite.memberTitle");
    case "checking":
      return t("invite.checking");
    default:
      return isTeam.value
        ? t("invite.teamTitle", { team: subject.value })
        : t("invite.title", { property: subject.value });
  }
});

const pending = ref(false);
const formError = ref("");
/* The field the message is about, if it is about one. */
const errorField = ref<"name" | "password" | null>(null);
const errorMessage = ref<HTMLElement | null>(null);

async function showError(message: string, field: "name" | "password" | null) {
  formError.value = message;
  errorField.value = field;
  await nextTick();
  errorMessage.value?.focus();
}

function clearError() {
  formError.value = "";
  errorField.value = null;
}

/* The heading takes the focus whenever the page turns into something else,
   unless a form message has it. */
const title = ref<HTMLElement | null>(null);
watch(view, async (next) => {
  if (next === "checking" || formError.value) return;
  await nextTick();
  title.value?.focus();
});

const passwordNotes = computed(() =>
  [
    view.value === "signUp" ? `${id}-password-hint` : `${id}-forgot`,
    errorField.value === "password" ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" "),
);
const name = ref("");
const password = ref("");

/* Chooses the team just joined and opens what there is of it. */
async function enterTeam(
  team: { cuid: string; name: string },
  role: "editor" | "viewer",
) {
  let properties = 0;
  try {
    const [{ teams }, { data }] = await Promise.all([
      $fetch<{ teams: { cuid: string; propertyCount: number }[] }>(
        "/api/teams",
      ),
      client.getSession(),
    ]);
    if (data?.user) choose(data.user.id, team.cuid);
    properties =
      teams.find((item) => item.cuid === team.cuid)?.propertyCount ?? 0;
  } catch {
    /* The membership stands; the team page shows the rest. */
  }
  clearNuxtData(TEAMS_DATA_KEY);
  $toast.success(t("invite.teamWelcome", { team: team.name }), {
    description: t(`invite.welcomeRole.${role}`),
    duration: 10_000,
  });
  await navigateTo(
    localePath(properties ? "/dashboard" : `/team/${team.cuid}`),
  );
}

async function accept() {
  pending.value = true;
  try {
    const result = await $fetch<{
      kind?: "project" | "team";
      project?: { cuid: string; name: string };
      team?: { cuid: string; name: string };
      role: "editor" | "viewer";
      alreadyMember: boolean;
    }>("/api/invitations/accept", { method: "POST", body: { token } });
    clearNuxtData(PROJECTS_DATA_KEY);
    if (result.alreadyMember) {
      memberPath.value = result.team
        ? `/team/${result.team.cuid}`
        : result.project
          ? `/project/${result.project.cuid}`
          : null;
      step.value = "member";
      return;
    }
    if (result.team) {
      await enterTeam(result.team, result.role);
      return;
    }
    if (!result.project) {
      await navigateTo(localePath("/dashboard"));
      return;
    }
    $toast.success(t("invite.welcome", { property: result.project.name }), {
      description: t(`invite.welcomeRole.${result.role}`),
      duration: 10_000,
    });
    await navigateTo(localePath(`/project/${result.project.cuid}`));
  } catch (failure) {
    const { status, code, data } = apiError(failure);
    if (code === "invitation_email_mismatch") {
      step.value = null;
      invitedMasked.value = String(data.invitedEmail);
    } else if (code === "already_member") {
      step.value = "member";
    } else if (code && GONE.has(code)) {
      step.value = null;
      gone.value = true;
    } else if (status === 401) {
      step.value = null;
      me.value = null;
    } else {
      step.value = "acceptFailed";
    }
  } finally {
    pending.value = false;
  }
}

async function sendVerification() {
  try {
    const result = await $fetch<{ sent: boolean }>("/api/resend-verification", {
      method: "POST",
      body: { email: invitation.value?.email, callbackURL: invitePath },
    });
    if (result.sent) $toast.success(t("invite.verifySent"));
    else $toast.error(t("invite.verifyNotSent"));
  } catch {
    $toast.error(t("invite.verifyNotSent"));
  }
}

async function logIn() {
  if (pending.value || !invitation.value) return;
  clearError();
  pending.value = true;
  /* No `callbackURL`: the client would leave the page before accepting. */
  const result = await signIn.email({
    email: invitation.value.email,
    password: password.value,
  });
  pending.value = false;
  if (result.error) {
    if (
      result.error.code === "EMAIL_NOT_VERIFIED" ||
      result.error.status === 403
    ) {
      step.value = "verify";
      await sendVerification();
      return;
    }
    const key = authErrorKey(result.error, "signIn");
    if (key === "auth.errors.tooManyRequests") await showError(t(key), null);
    else await showError(t("invite.signInFailed"), "password");
    return;
  }
  await readSession();
  if (view.value === "confirm") await accept();
}

async function createAccount() {
  if (pending.value || !invitation.value) return;
  clearError();
  if (!name.value.trim()) {
    return showError(t("invite.nameRequired"), "name");
  }
  if (password.value.length < 8) {
    return showError(t("invite.passwordShort"), "password");
  }
  if (password.value.length > 128) {
    return showError(t("auth.errors.passwordTooLong"), "password");
  }
  pending.value = true;
  const result = await signUp.email({
    name: name.value.trim(),
    email: invitation.value.email,
    password: password.value,
    locale: locale.value,
    callbackURL: invitePath,
  });
  pending.value = false;
  if (result.error) {
    if (result.error.code?.startsWith("USER_ALREADY_EXISTS")) {
      hasAccount.value = true;
      await showError(t("invite.accountExists"), null);
    } else if (result.error.code === INVITATION_REQUIRED) {
      signUpRefused.value = true;
    } else {
      const key = authErrorKey(result.error, "signUp");
      await showError(
        t(key === "auth.errors.tooManyRequests" ? key : "invite.signUpFailed"),
        null,
      );
    }
    return;
  }
  await readSession();
  /* No session yet: the address has to be confirmed first. */
  if (me.value === null) step.value = "verify";
  else if (view.value === "confirm") await accept();
}

function useExistingAccount() {
  clearError();
  hasAccount.value = true;
}

function confirmedAddress() {
  clearError();
  hasAccount.value = true;
  step.value = null;
  void readSession();
}

async function switchAccount() {
  await signOut();
  clearError();
  invitedMasked.value = null;
  password.value = "";
  await readSession();
}

const maskedInvite = computed(
  () =>
    invitedMasked.value ??
    (invitation.value ? maskInvitedEmail(invitation.value.email) : ""),
);
</script>

<template>
  <div class="w-full max-w-[460px] py-8">
    <AppBrandMark class="mb-6" />

    <div
      class="rounded-xl bg-card p-6 wrap-anywhere shadow-card sm:p-8"
      :data-invite="view"
    >
      <h1
        ref="title"
        tabindex="-1"
        class="font-serif text-[25px] leading-tight font-normal text-fg outline-none"
        :class="view === 'checking' ? 'sr-only' : ''"
      >
        {{ heading }}
      </h1>

      <div v-if="view === 'checking'" role="status" class="space-y-3">
        <span class="sr-only">{{ t("invite.checking") }}</span>
        <span class="block h-6 w-3/4 animate-pulse rounded bg-raised" />
        <span class="block h-4 w-1/2 animate-pulse rounded bg-raised" />
        <span class="block h-11 animate-pulse rounded-md bg-raised" />
      </div>

      <template v-else-if="view === 'invalid'">
        <p class="mt-3 text-[14.5px] text-fg-2">
          {{ t("invite.invalidText") }}
        </p>
        <template v-if="me">
          <p class="mt-3 text-[14.5px] text-fg-2">
            {{ t(isTeam ? "invite.teamMaybeUsed" : "invite.invalidMaybeUsed") }}
          </p>
          <Button as-child class="mt-6 h-11 w-full">
            <NuxtLink :to="localePath('/dashboard')">
              {{ t("invite.toProperties") }}
            </NuxtLink>
          </Button>
        </template>
        <Button v-else as-child class="mt-6 h-11 w-full">
          <NuxtLink :to="localePath('/login')">
            {{ t("invite.signIn") }}
          </NuxtLink>
        </Button>
      </template>

      <template v-else-if="view === 'failed' || view === 'acceptFailed'">
        <p class="mt-3 text-[14.5px] text-fg-2" role="alert">
          {{
            t(view === "failed" ? "invite.checkFailed" : "invite.acceptFailed")
          }}
        </p>
        <Button
          class="mt-6 h-11 w-full"
          :loading="pending"
          @click="view === 'failed' ? preview.refresh() : accept()"
        >
          {{ t("invite.retry") }}
        </Button>
      </template>

      <template v-else-if="view === 'member'">
        <Button as-child class="mt-6 h-11 w-full">
          <NuxtLink :to="localePath(memberPath ?? '/dashboard')">
            {{
              t(
                !memberPath
                  ? "invite.toProperties"
                  : isTeam
                    ? "invite.toTeam"
                    : "invite.toProperty",
              )
            }}
          </NuxtLink>
        </Button>
      </template>

      <template v-else-if="view === 'verify'">
        <p class="mt-3 text-[14.5px] text-fg-2">
          {{ t("invite.verifyText", { email: invitation?.email }) }}
        </p>
        <Button class="mt-6 h-11 w-full" @click="sendVerification">
          {{ t("invite.verifyResend") }}
        </Button>
        <Button
          variant="outline"
          class="mt-2 h-11 w-full"
          @click="confirmedAddress"
        >
          {{ t("invite.verifyDone") }}
        </Button>
      </template>

      <template v-else-if="view === 'closed'">
        <p class="mt-3 text-[14.5px] text-fg-2">
          {{ t("invite.closedText") }}
        </p>
        <p class="mt-3 text-[14.5px] text-fg-2">
          {{ t("invite.closedHint", { email: invitation?.email }) }}
        </p>
        <Button class="mt-6 h-11 w-full" @click="useExistingAccount">
          {{ t("invite.haveAccount") }}
        </Button>
      </template>

      <template v-else-if="view === 'mismatch'">
        <p class="mt-3 text-[14.5px] text-fg">
          {{
            t("invite.mismatchText", {
              current: me?.email,
              invited: maskedInvite,
            })
          }}
        </p>
        <p class="mt-2 text-[14.5px] text-fg-2">
          {{ t("invite.mismatchHint") }}
        </p>
        <Button class="mt-6 h-11 w-full" @click="switchAccount">
          {{ t("invite.switchAccount") }}
        </Button>
        <Button as-child variant="outline" class="mt-2 h-11 w-full">
          <NuxtLink :to="localePath('/dashboard')">
            {{ t("invite.toProperties") }}
          </NuxtLink>
        </Button>
      </template>

      <template v-else-if="invitation">
        <div class="mt-4 border-y border-line-soft py-3 text-[14.5px]">
          <dl class="flex justify-between gap-4">
            <dt class="text-fg-2">{{ t("invite.yourRole") }}</dt>
            <dd class="font-medium text-fg">
              {{ t(`access.role.${invitation.role}`) }}
            </dd>
          </dl>
          <p class="mt-1 text-[13px] text-fg-2">
            {{
              t(`${isTeam ? "teams" : "members"}.rolesText.${invitation.role}`)
            }}
          </p>
        </div>

        <template v-if="view === 'confirm'">
          <p class="mt-4 text-[14px] text-fg-2">
            {{ t("invite.signedInAs", { email: me?.email }) }}
          </p>
          <Button class="mt-3 h-11 w-full" :loading="pending" @click="accept">
            {{ t("invite.accept") }}
          </Button>
          <Button as-child variant="outline" class="mt-2 h-11 w-full">
            <NuxtLink :to="localePath('/dashboard')">
              {{ t("invite.toProperties") }}
            </NuxtLink>
          </Button>
        </template>

        <form
          v-else
          class="mt-4 space-y-4"
          novalidate
          @submit.prevent="view === 'signIn' ? logIn() : createAccount()"
        >
          <div class="space-y-1.5">
            <label :for="`${id}-email`" class="block text-sm text-fg">
              {{ t("invite.email") }}
            </label>
            <Input
              :id="`${id}-email`"
              type="email"
              autocomplete="username"
              class="h-11"
              readonly
              :model-value="invitation.email"
            />
          </div>

          <div v-if="view === 'signUp'" class="space-y-1.5">
            <label :for="`${id}-name`" class="block text-sm text-fg">
              {{ t("invite.name") }}
            </label>
            <Input
              :id="`${id}-name`"
              v-model="name"
              class="h-11"
              autocomplete="name"
              :aria-invalid="errorField === 'name' ? 'true' : undefined"
              :aria-describedby="
                errorField === 'name' ? `${id}-error` : undefined
              "
            />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-3">
              <label :for="`${id}-password`" class="block text-sm text-fg">
                {{ t("invite.password") }}
              </label>
              <NuxtLink
                v-if="view === 'signIn'"
                :to="localePath('/forgot-password')"
                class="text-[13px] text-blue-ink"
              >
                {{ t("invite.forgot") }}
              </NuxtLink>
            </div>
            <Input
              :id="`${id}-password`"
              v-model="password"
              type="password"
              class="h-11"
              :autocomplete="
                view === 'signIn' ? 'current-password' : 'new-password'
              "
              :aria-invalid="errorField === 'password' ? 'true' : undefined"
              :aria-describedby="passwordNotes"
            />
            <p
              v-if="view === 'signUp'"
              :id="`${id}-password-hint`"
              class="text-[13px] text-fg-2"
            >
              {{ t("invite.passwordHint") }}
            </p>
            <p v-else :id="`${id}-forgot`" class="text-[13px] text-fg-2">
              {{ t("invite.forgotReturn") }}
            </p>
          </div>

          <p
            v-if="formError"
            :id="`${id}-error`"
            ref="errorMessage"
            tabindex="-1"
            class="text-sm text-destructive"
            role="alert"
          >
            {{ formError }}
          </p>

          <AppLegalLinks v-if="view === 'signUp'" />

          <Button type="submit" class="h-11 w-full" :loading="pending">
            {{ t(view === "signIn" ? "invite.signInAccept" : "invite.create") }}
          </Button>
        </form>
      </template>
    </div>
  </div>
</template>
