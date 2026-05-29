<script setup lang="ts">
import { z } from "zod";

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

const schema = toTypedSchema(z.object({ email: z.string().email() }));
const { handleSubmit } = useForm({ validationSchema: schema });
const loading = ref(false);
const submitted = ref(false);

const onSubmit = handleSubmit(async (values) => {
  loading.value = true;
  // Better Auth client exposes the trigger as forgetPassword (intentional
  // misspelling that has stuck). Fall back to a direct API call if the
  // generated client typing doesn't surface it in this version.
  const result = await (
    client as unknown as {
      forgetPassword?: (args: {
        email: string;
        redirectTo: string;
      }) => Promise<{ error?: { message?: string } }>;
    }
  ).forgetPassword?.({
    email: values.email,
    redirectTo: `${window.location.origin}${localePath("/reset-password")}`,
  });

  if (!result) {
    await $fetch("/api/auth/forget-password", {
      method: "POST",
      body: {
        email: values.email,
        redirectTo: `${window.location.origin}${localePath("/reset-password")}`,
      },
    }).catch(() => null);
  } else if (result.error) {
    $toast.error(t("auth.errors.resetFailed"), {
      description: result.error.message ?? t("auth.errors.generic"),
    });
    loading.value = false;
    return;
  }

  loading.value = false;
  submitted.value = true;
  $toast.success(t("auth.forgotPassword.sent"));
});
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
            stroke="#151515"
            stroke-width="1.5"
            fill="none"
          />
          <line
            x1="9.5"
            y1="9.5"
            x2="13"
            y2="13"
            stroke="#151515"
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
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">
        {{ $t("auth.forgotPassword.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.forgotPassword.subheading") }}
      </p>

      <!-- Success state -->
      <p v-if="submitted" class="text-sm text-muted-foreground mb-6">
        {{ $t("auth.forgotPassword.sent") }}
      </p>

      <form
        v-else
        id="forgot-form"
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
              :placeholder="$t('auth.placeholders.email')"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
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
