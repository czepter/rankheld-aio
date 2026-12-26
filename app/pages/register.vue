<script setup lang="ts">
import { z } from "zod";

import { authErrorKey } from "~/utils/auth-error";
import {
  emailField,
  passwordField,
  focusFirstInvalid,
} from "~/utils/auth-schemas";
import { deriveName } from "~/utils/derive-name";
import { INVITATION_REQUIRED } from "~~/shared/utils/registration";

definePageMeta({
  title: "auth.register.title",
  description: "auth.register.description",
  layout: "auth",
});

z.config({ jitless: true });

const { signUp, isAuthenticated } = useAuth();
const router = useRouter();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t, locale } = useI18n();

if (isAuthenticated.value) {
  await router.replace("/dashboard");
}

/* If this cannot be read, the form shows and the server decides. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { data: registration } = await useAsyncData("registration", () =>
  $fetch<{ inviteRequired: boolean }>("/api/registration", { headers }).catch(
    () => ({ inviteRequired: false }),
  ),
);
const inviteRequired = computed(
  () => registration.value?.inviteRequired === true,
);

/* The invitation is in the fragment, which only the browser sees. It goes into
   the request body and nowhere else. */
const invitationToken = ref("");
const mounted = ref(false);
/* The server refused the invitation that was sent. */
const refused = ref(false);
const refusal = ref<HTMLElement | null>(null);
function readInvitation() {
  invitationToken.value =
    new URLSearchParams(window.location.hash.slice(1)).get("invite") ?? "";
  refused.value = false;
}
onMounted(() => {
  readInvitation();
  mounted.value = true;
  window.addEventListener("hashchange", readInvitation);
});
onBeforeUnmount(() => window.removeEventListener("hashchange", readInvitation));

const view = computed(() => {
  if (submitted.value) return "sent";
  if (!inviteRequired.value) return "form";
  if (!mounted.value) return "loading";
  return invitationToken.value ? "form" : "closed";
});

const schema = toTypedSchema(
  z.object({
    email: emailField(t),
    password: passwordField(t),
  }),
);
const { handleSubmit } = useForm({ validationSchema: schema });
const loading = ref(false);
const submitted = ref(false);

/* With `novalidate` the form shows its own messages; the first wrong field
   takes the keyboard (RANKH-128). */
const form = ref<HTMLFormElement | null>(null);
async function onInvalid() {
  await nextTick();
  focusFirstInvalid(form.value);
}

const onSubmit = handleSubmit(async (values) => {
  loading.value = true;
  refused.value = false;
  const result = await signUp.email({
    name: deriveName(values.email),
    email: values.email,
    password: values.password,
    locale: locale.value,
    callbackURL: localePath("/dashboard"),
    ...(invitationToken.value && { invitationToken: invitationToken.value }),
  });
  loading.value = false;

  if (result.error) {
    if (result.error.code === INVITATION_REQUIRED) {
      refused.value = true;
      await nextTick();
      refusal.value?.focus();
      return;
    }
    $toast.error(t("auth.errors.signUpFailed"), {
      description: t(authErrorKey(result.error, "signUp")),
    });
    return;
  }

  submitted.value = true;
  $toast.success(t("auth.register.verifySent"));
}, onInvalid);
</script>

<template>
  <div class="w-full max-w-[380px]">
    <!-- Logo -->
    <div class="flex items-center gap-2.5 mb-7">
      <div
        class="w-7 h-7 bg-primary rounded-sm flex items-center justify-center shrink-0"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle
            cx="6.5"
            cy="6.5"
            r="4"
            stroke="var(--on-fg)"
            stroke-width="1.5"
            fill="none"
          />
          <line
            x1="9.5"
            y1="9.5"
            x2="13"
            y2="13"
            stroke="var(--on-fg)"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      </div>
      <span class="text-sm font-bold tracking-tight text-foreground">
        Rankheld
      </span>
    </div>

    <!-- Card -->
    <div class="bg-card border border-border rounded-md p-8">
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-6">
        {{ $t("auth.register.heading") }}
      </h1>

      <!-- Success state -->
      <div
        v-if="view === 'sent'"
        class="space-y-3 text-sm text-muted-foreground"
      >
        <p>{{ $t("auth.register.verifySent") }}</p>
        <p>{{ $t("auth.register.checkInbox") }}</p>
      </div>

      <div v-else-if="view === 'loading'" role="status" class="space-y-3">
        <span class="sr-only">{{ $t("auth.register.loading") }}</span>
        <span class="block h-9 animate-pulse rounded-md bg-muted" />
        <span class="block h-9 animate-pulse rounded-md bg-muted" />
      </div>

      <p v-else-if="view === 'closed'" class="text-sm text-muted-foreground">
        {{ $t("auth.register.closed") }}
      </p>

      <form
        v-else
        id="register-form"
        ref="form"
        novalidate
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="register-email">
              {{ $t("auth.fields.email") }}
            </FieldLabel>
            <Input
              id="register-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :aria-describedby="
                errors.length ? 'register-email-error' : undefined
              "
              v-bind="field"
            />
            <FieldError
              v-if="errors.length"
              id="register-email-error"
              :errors
            />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="register-password">
              {{ $t("auth.fields.password") }}
            </FieldLabel>
            <Input
              id="register-password"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              :aria-describedby="
                errors.length ? 'register-password-error' : undefined
              "
              v-bind="field"
            />
            <FieldDescription>
              {{ $t("auth.fields.passwordHint") }}
            </FieldDescription>
            <FieldError
              v-if="errors.length"
              id="register-password-error"
              :errors
            />
          </Field>
        </VeeField>
        <p
          v-if="refused"
          ref="refusal"
          tabindex="-1"
          role="alert"
          class="text-sm text-destructive"
        >
          {{ $t("auth.register.invalidInvitation") }}
        </p>
        <Button type="submit" form="register-form" class="w-full mt-1" :loading>
          {{ $t("auth.register.submit") }}
        </Button>
      </form>

      <p class="mt-5 text-center text-[13px] text-muted-foreground">
        {{ $t("auth.register.haveAccount") }}
        <NuxtLink
          :to="localePath('/login')"
          class="text-foreground font-medium hover:text-primary transition-colors ml-1"
        >
          {{ $t("auth.register.signIn") }} →
        </NuxtLink>
      </p>
    </div>

    <AppLegalLinks class="mt-4 justify-center" />
  </div>
</template>
