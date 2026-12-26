<script setup lang="ts">
import { z } from "zod";

import { authErrorKey, type AuthErrorLike } from "~/utils/auth-error";
import { emailField, focusFirstInvalid } from "~/utils/auth-schemas";

definePageMeta({
  title: "auth.forgotPassword.title",
  description: "auth.forgotPassword.description",
  layout: "auth",
});

z.config({ jitless: true });

const { client } = useAuth();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const schema = toTypedSchema(z.object({ email: emailField(t) }));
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
  const redirectTo = `${window.location.origin}${localePath("/reset-password")}`;
  // Better Auth's core password reset operation is requestPasswordReset,
  // which maps to POST /api/auth/request-password-reset.
  const result = await (
    client as unknown as {
      requestPasswordReset?: (args: {
        email: string;
        redirectTo: string;
      }) => Promise<{ error?: AuthErrorLike }>;
    }
  ).requestPasswordReset?.({
    email: values.email,
    redirectTo,
  });

  if (!result) {
    await $fetch("/api/auth/request-password-reset", {
      method: "POST",
      body: {
        email: values.email,
        redirectTo,
      },
    }).catch(() => null);
  } else if (result.error) {
    $toast.error(t("auth.errors.resetFailed"), {
      description: t(authErrorKey(result.error, "requestReset")),
    });
    loading.value = false;
    return;
  }

  loading.value = false;
  submitted.value = true;
  $toast.success(t("auth.forgotPassword.sent"));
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
      <span class="text-sm font-bold tracking-tight text-foreground"
        >rankheld</span
      >
    </div>

    <!-- Card -->
    <div class="bg-card border border-border rounded-md p-8">
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-6">
        {{ $t("auth.forgotPassword.heading") }}
      </h1>

      <!-- Success state -->
      <p v-if="submitted" class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.forgotPassword.sent") }}
      </p>

      <form
        v-else
        id="forgot-form"
        ref="form"
        novalidate
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <VeeField v-slot="{ field, errors }" name="email">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="forgot-email">
              {{ $t("auth.fields.email") }}
            </FieldLabel>
            <Input
              id="forgot-email"
              type="email"
              autocomplete="email"
              :aria-invalid="!!errors.length"
              :aria-describedby="
                errors.length ? 'forgot-email-error' : undefined
              "
              v-bind="field"
            />
            <FieldError v-if="errors.length" id="forgot-email-error" :errors />
          </Field>
        </VeeField>

        <Button type="submit" form="forgot-form" class="w-full mt-1" :loading>
          {{ $t("auth.forgotPassword.submit") }}
        </Button>
      </form>

      <p class="mt-5 text-center text-[13px] text-muted-foreground">
        <NuxtLink
          :to="localePath('/login')"
          class="text-foreground font-medium hover:text-primary transition-colors"
        >
          ← {{ $t("auth.forgotPassword.backToLogin") }}
        </NuxtLink>
      </p>
    </div>
  </div>
</template>
