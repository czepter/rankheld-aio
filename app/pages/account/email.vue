<script setup lang="ts">
import { z } from "zod";

import { authErrorKey, type AuthErrorLike } from "~/utils/auth-error";
import { emailField } from "~/utils/auth-schemas";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.email.pageTitle",
});

z.config({ jitless: true });

const { client } = useAuth();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const emailSchema = toTypedSchema(z.object({ email: emailField(t) }));
const emailForm = useForm({ validationSchema: emailSchema });
const emailLoading = ref(false);

const submitEmail = emailForm.handleSubmit(async (values) => {
  emailLoading.value = true;
  const res = await (
    client as unknown as {
      changeEmail?: (args: {
        newEmail: string;
        callbackURL: string;
      }) => Promise<{ error?: AuthErrorLike }>;
    }
  ).changeEmail?.({
    newEmail: values.email,
    callbackURL: `${window.location.origin}${localePath("/account/email")}`,
  });
  emailLoading.value = false;

  if (res?.error) {
    $toast.error(t("account.emailChangeFailed"), {
      description: t(authErrorKey(res.error, "changeEmail")),
    });
    return;
  }

  $toast.success(t("account.emailChangeSent"));
  emailForm.resetForm();
});
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.nav.email')">
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.email.heading") }}</CardTitle>
      </CardHeader>
      <CardContent>
        <form id="account-email-form" @submit="submitEmail">
          <FieldGroup>
            <VeeField v-slot="{ field, errors }" name="email">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="account-new-email">
                  {{ $t("account.email.newEmail") }}
                </FieldLabel>
                <Input
                  id="account-new-email"
                  type="email"
                  autocomplete="email"
                  :aria-invalid="!!errors.length"
                  :aria-describedby="
                    errors.length ? 'account-new-email-error' : undefined
                  "
                  v-bind="field"
                />
                <FieldError
                  v-if="errors.length"
                  id="account-new-email-error"
                  :errors
                />
              </Field>
            </VeeField>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter class="justify-end">
        <Button type="submit" form="account-email-form" :loading="emailLoading">
          {{ $t("account.email.submit") }}
        </Button>
      </CardFooter>
    </Card>
  </AppAccountSettingsShell>
</template>
