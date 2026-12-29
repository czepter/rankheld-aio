<script setup lang="ts">
import { z } from "zod";

import { Switch } from "~/components/ui/switch";
import { detectSecureCookie } from "~/composables/useSecureCookie";
import { authErrorKey } from "~/utils/auth-error";
import {
  emailField,
  passwordField,
  focusFirstInvalid,
} from "~/utils/auth-schemas";

definePageMeta({
  title: "auth.login.title",
  description: "auth.login.description",
  layout: "auth",
});

z.config({ jitless: true });

const { signIn, isAuthenticated } = useAuth();
const router = useRouter();
const localePath = useLocalePath();
const route = useRoute();
const { $toast } = useNuxtApp();
const { t } = useI18n();
const forgotPasswordPath = localePath("/forgot-password");
const registerPath = localePath("/register");

const redirect = computed(() => {
  const raw =
    typeof route.query.redirect === "string" ? route.query.redirect : "";
  // Only allow same-origin relative paths: starts with single '/' (not '//' which is protocol-relative)
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) {
    return raw;
  }
  return "/dashboard";
});

if (isAuthenticated.value) {
  await router.replace(redirect.value);
}

const schema = toTypedSchema(
  z.object({
    email: emailField(t),
    password: passwordField(t),
    rememberMe: z.boolean(),
  }),
);
const { handleSubmit } = useForm({
  validationSchema: schema,
  initialValues: {
    rememberMe: false,
  },
});

const loading = ref(false);

/* With `novalidate` the form shows its own messages; the first wrong field
   takes the keyboard (RANKH-128). */
const form = ref<HTMLFormElement | null>(null);
async function onInvalid() {
  await nextTick();
  focusFirstInvalid(form.value);
}

const onSubmit = handleSubmit(async (values) => {
  loading.value = true;
  const result = await signIn.email({
    email: values.email,
    password: values.password,
    rememberMe: values.rememberMe,
    callbackURL: redirect.value,
  });
  loading.value = false;

  if (result.error) {
    // Hard email-verification gate: Better Auth refuses the sign-in for an
    // unverified user (no session created) and sends nothing — it only sends a
    // verification email on sign-in when `sendOnSignIn` is enabled, which we do
    // not. Route to the waiting room instead of dead-ending on a raw error
    // toast; that page performs the throttled send itself and reports the real
    // delivery outcome.
    if (
      result.error.code === "EMAIL_NOT_VERIFIED" ||
      result.error.status === 403
    ) {
      // The address can't ride the URL: the global `sensitive-auth-query`
      // middleware strips `email` from every query (leaking it in logs/referrers
      // is the very thing it guards against), and under the hard gate there is
      // no session for the waiting room to read it back from. Hand it off via a
      // short-lived cookie instead — same channel as the page's `vep_sent`.
      const pendingEmail = useCookie<string | null>("vep_email", {
        maxAge: 60 * 10,
        sameSite: "lax",
        secure: detectSecureCookie(),
      });
      pendingEmail.value = values.email;
      // `useCookie` is reactive: it only writes `document.cookie` on the next
      // flush, not on assignment. Without this tick the navigation wins the race
      // and the waiting room reads an empty cookie ("Missing email"). nextTick
      // flushes the pre-watcher so the cookie is committed before we leave.
      await nextTick();
      await router.push(localePath("/verify-email-pending"));
      return;
    }
    $toast.error(t("auth.errors.signInFailed"), {
      description: t(authErrorKey(result.error, "signIn")),
    });
    return;
  }

  await router.push(redirect.value);
}, onInvalid);

const isDevMode = import.meta.dev;
const devAutoLoginLoading = ref(false);
async function devAutoLogin() {
  devAutoLoginLoading.value = true;
  try {
    await $fetch("/api/dev/auto-login", { method: "POST" });
    await router.push(redirect.value);
  } catch (error) {
    $toast.error("Dev-Login fehlgeschlagen", {
      description: error instanceof Error ? error.message : String(error),
    });
  } finally {
    devAutoLoginLoading.value = false;
  }
}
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
        {{ $t("auth.login.heading") }}
      </h1>

      <form
        id="login-form"
        ref="form"
        novalidate
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="login-email">
              {{ $t("auth.fields.email") }}
            </FieldLabel>
            <Input
              id="login-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :aria-describedby="
                errors.length ? 'login-email-error' : undefined
              "
              v-bind="field"
            />
            <FieldError v-if="errors.length" id="login-email-error" :errors />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <div class="flex items-center justify-between">
              <FieldLabel for="login-password">
                {{ $t("auth.fields.password") }}
              </FieldLabel>
              <NuxtLink
                :to="forgotPasswordPath"
                class="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {{ $t("auth.login.forgot") }}
              </NuxtLink>
            </div>
            <Input
              id="login-password"
              type="password"
              autocomplete="current-password"
              :aria-invalid="!!errors.length"
              :aria-describedby="
                errors.length ? 'login-password-error' : undefined
              "
              v-bind="field"
            />
            <FieldError
              v-if="errors.length"
              id="login-password-error"
              :errors
            />
          </Field>
        </VeeField>

        <VeeField v-slot="{ value, handleChange }" name="rememberMe">
          <div class="flex items-center justify-between gap-4 py-1">
            <FieldLabel
              for="login-remember-me"
              class="text-xs text-muted-foreground"
            >
              {{ $t("auth.login.rememberMe") }}
            </FieldLabel>
            <Switch
              id="login-remember-me"
              name="rememberMe"
              :model-value="value"
              @update:model-value="handleChange"
            />
          </div>
        </VeeField>

        <Button type="submit" form="login-form" class="w-full mt-1" :loading>
          {{ $t("auth.login.submit") }}
        </Button>
      </form>

      <p class="mt-5 text-center text-[13px] text-muted-foreground">
        {{ $t("auth.login.noAccountPrompt") }}
        <NuxtLink
          :to="registerPath"
          class="text-foreground font-medium hover:text-primary transition-colors ml-1"
        >
          {{ $t("auth.login.noAccount") }} →
        </NuxtLink>
      </p>

      <div
        v-if="isDevMode"
        class="mt-4 border-t border-dashed border-border pt-4"
      >
        <Button
          type="button"
          variant="outline"
          class="w-full"
          :loading="devAutoLoginLoading"
          @click="devAutoLogin"
        >
          Dev-Login
        </Button>
      </div>
    </div>

    <AppLegalLinks class="mt-4 justify-center" />
  </div>
</template>
