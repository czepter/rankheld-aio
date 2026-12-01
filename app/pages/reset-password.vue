<script setup lang="ts">
import { z } from "zod";

definePageMeta({
  title: "auth.resetPassword.title",
  description: "auth.resetPassword.description",
  layout: "auth",
});

z.config({ jitless: true });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { client } = useAuth();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const token = computed(() =>
  typeof route.query.token === "string" ? route.query.token : "",
);

const schema = toTypedSchema(
  z
    .object({
      password: z.string().min(8).max(128),
      confirm: z.string().min(8).max(128),
    })
    .refine((d) => d.password === d.confirm, {
      message: "passwords don't match",
      path: ["confirm"],
    }),
);
const { handleSubmit } = useForm({ validationSchema: schema });
const loading = ref(false);

const onSubmit = handleSubmit(async (values) => {
  if (!token.value) {
    $toast.error(t("auth.resetPassword.missingToken"));
    return;
  }
  loading.value = true;
  const result = await client.resetPassword({
    newPassword: values.password,
    token: token.value,
  });
  loading.value = false;

  if (result.error) {
    $toast.error(t("auth.errors.resetFailed"), {
      description: result.error.message ?? t("auth.errors.generic"),
    });
    return;
  }

  $toast.success(t("auth.resetPassword.success"));
  await router.push(localePath("/login"));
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
      <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">
        {{ $t("auth.resetPassword.heading") }}
      </h1>
      <p class="text-sm text-muted-foreground leading-relaxed mb-6">
        {{ $t("auth.resetPassword.subheading") }}
      </p>

      <form id="reset-form" class="flex flex-col gap-4" @submit="onSubmit">
        <VeeField v-slot="{ field, errors }" name="password">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="reset-password">
              {{ $t("auth.fields.newPassword") }}
            </FieldLabel>
            <Input
              id="reset-password"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
          </Field>
        </VeeField>
        <VeeField v-slot="{ field, errors }" name="confirm">
          <Field :data-invalid="!!errors.length">
            <FieldLabel for="reset-confirm">
              {{ $t("auth.fields.confirmPassword") }}
            </FieldLabel>
            <Input
              id="reset-confirm"
              type="password"
              autocomplete="new-password"
              :aria-invalid="!!errors.length"
              v-bind="field"
            />
            <FieldError v-if="errors.length" :errors />
          </Field>
        </VeeField>

        <Button type="submit" form="reset-form" class="w-full mt-1" :loading>
          {{ $t("auth.resetPassword.submit") }}
        </Button>
      </form>
    </div>
  </div>
</template>
