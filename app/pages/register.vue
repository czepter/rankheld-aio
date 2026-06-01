<script setup lang="ts">
import { z } from "zod";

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

const schema = toTypedSchema(
  z
    .object({
      name: z.string().min(2).max(64),
      email: z.string().email(),
      password: z.string().min(8).max(128),
      confirmPassword: z.string().min(8).max(128),
    })
    .refine((values) => values.password === values.confirmPassword, {
      path: ["confirmPassword"],
      message: t("auth.errors.passwordMismatch"),
    }),
);
const { handleSubmit } = useForm({ validationSchema: schema });
const loading = ref(false);
const submitted = ref(false);

const onSubmit = handleSubmit(async (values) => {
  loading.value = true;
  const result = await signUp.email({
    name: values.name,
    email: values.email,
    password: values.password,
    // @ts-expect-error custom field added via Better Auth additionalFields
    locale: locale.value,
    callbackURL: localePath("/dashboard"),
  });
  loading.value = false;

  if (result.error) {
    $toast.error(t("auth.errors.signUpFailed"), {
      description: result.error.message ?? t("auth.errors.generic"),
    });
    return;
  }

  submitted.value = true;
  $toast.success(t("auth.register.verifySent"));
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
      <span class="text-sm font-bold tracking-tight text-foreground">
        Search Console
      </span>
    </div>

    <!-- Card -->
    <div class="bg-card border border-border rounded-md p-8">
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">
        {{ $t("auth.register.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.register.subheading") }}
      </p>

      <!-- Success state -->
      <div v-if="submitted" class="space-y-3 text-sm text-muted-foreground">
        <p>{{ $t("auth.register.verifySent") }}</p>
        <p>{{ $t("auth.register.checkInbox") }}</p>
      </div>

      <form
        v-else
        id="register-form"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <VeeField v-slot="{ field, errors }" name="name">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="register-name">
              {{ $t("auth.fields.name") }}
            </FieldLabel>
            <Input
              id="register-name"
              autocomplete="name"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.name')"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
          </Field>
        </VeeField>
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
              :placeholder="$t('auth.placeholders.email')"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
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
              :placeholder="$t('auth.placeholders.newPassword')"
              v-bind="field"
            />
            <FieldDescription>
              {{ $t("auth.fields.passwordHint") }}
            </FieldDescription>
            <FieldError v-if="errors.length" :errors />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="confirmPassword">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="register-password-confirm">
              {{ $t("auth.fields.confirmPassword") }}
            </FieldLabel>
            <Input
              id="register-password-confirm"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              :placeholder="$t('auth.placeholders.confirmPassword')"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
          </Field>
        </VeeField>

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
  </div>
</template>
