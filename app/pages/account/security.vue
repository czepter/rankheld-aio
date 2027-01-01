<script setup lang="ts">
import { z } from "zod";

import { authErrorKey, type AuthErrorLike } from "~/utils/auth-error";
import { passwordField } from "~/utils/auth-schemas";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.security.pageTitle",
});

z.config({ jitless: true });

const { client } = useAuth();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const pwSchema = toTypedSchema(
  z
    .object({
      currentPassword: passwordField(t),
      newPassword: passwordField(t),
      confirm: passwordField(t),
    })
    .refine((data) => data.newPassword === data.confirm, {
      error: () => t("auth.errors.passwordMismatch"),
      path: ["confirm"],
    }),
);
const pwForm = useForm({ validationSchema: pwSchema });
const pwLoading = ref(false);

const submitPw = pwForm.handleSubmit(async (values) => {
  pwLoading.value = true;
  const res = await (
    client as unknown as {
      changePassword?: (args: {
        currentPassword: string;
        newPassword: string;
        revokeOtherSessions: boolean;
      }) => Promise<{ error?: AuthErrorLike }>;
    }
  ).changePassword?.({
    currentPassword: values.currentPassword,
    newPassword: values.newPassword,
    revokeOtherSessions: true,
  });
  pwLoading.value = false;

  if (res?.error) {
    $toast.error(t("account.passwordChangeFailed"), {
      description: t(authErrorKey(res.error, "changePassword")),
    });
    return;
  }

  $toast.success(t("account.passwordChanged"));
  pwForm.resetForm();
});
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.nav.security')">
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.password.heading") }}</CardTitle>
        <CardDescription>
          {{ $t("account.password.revokeNotice") }}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form id="account-password-form" @submit="submitPw">
          <FieldGroup>
            <VeeField v-slot="{ field, errors }" name="currentPassword">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="account-current-password">
                  {{ $t("account.password.current") }}
                </FieldLabel>
                <Input
                  id="account-current-password"
                  type="password"
                  autocomplete="current-password"
                  :aria-invalid="!!errors.length"
                  :aria-describedby="
                    errors.length ? 'account-current-password-error' : undefined
                  "
                  v-bind="field"
                />
                <FieldError
                  v-if="errors.length"
                  id="account-current-password-error"
                  :errors
                />
              </Field>
            </VeeField>
            <VeeField v-slot="{ field, errors }" name="newPassword">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="account-new-password">
                  {{ $t("auth.fields.newPassword") }}
                </FieldLabel>
                <Input
                  id="account-new-password"
                  type="password"
                  autocomplete="new-password"
                  :aria-invalid="!!errors.length"
                  :aria-describedby="
                    errors.length ? 'account-new-password-error' : undefined
                  "
                  v-bind="field"
                />
                <FieldError
                  v-if="errors.length"
                  id="account-new-password-error"
                  :errors
                />
              </Field>
            </VeeField>
            <VeeField v-slot="{ field, errors }" name="confirm">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="account-confirm-password">
                  {{ $t("auth.fields.confirmPassword") }}
                </FieldLabel>
                <Input
                  id="account-confirm-password"
                  type="password"
                  autocomplete="new-password"
                  :aria-invalid="!!errors.length"
                  :aria-describedby="
                    errors.length ? 'account-confirm-password-error' : undefined
                  "
                  v-bind="field"
                />
                <FieldError
                  v-if="errors.length"
                  id="account-confirm-password-error"
                  :errors
                />
              </Field>
            </VeeField>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter class="justify-end">
        <Button type="submit" form="account-password-form" :loading="pwLoading">
          {{ $t("account.password.submit") }}
        </Button>
      </CardFooter>
    </Card>
  </AppAccountSettingsShell>
</template>
