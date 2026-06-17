<script setup lang="ts">
import { z } from "zod";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Email settings",
});

z.config({ jitless: true });

const { client } = useAuth();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const emailSchema = toTypedSchema(z.object({ email: z.string().email() }));
const emailForm = useForm({ validationSchema: emailSchema });
const emailLoading = ref(false);

const submitEmail = emailForm.handleSubmit(async (values) => {
  emailLoading.value = true;
  const res = await (
    client as unknown as {
      changeEmail?: (args: {
        newEmail: string;
        callbackURL: string;
      }) => Promise<{ error?: { message?: string } }>;
    }
  ).changeEmail?.({
    newEmail: values.email,
    callbackURL: `${window.location.origin}${localePath("/account/email")}`,
  });
  emailLoading.value = false;

  if (res?.error) {
    $toast.error(t("account.emailChangeFailed"), {
      description: res.error.message ?? t("auth.errors.generic"),
    });
    return;
  }

  $toast.success(t("account.emailChangeSent"));
  emailForm.resetForm();
});
</script>

<template>
  <AppAccountSettingsShell
    title="Email"
    description="Change the address used for sign-in and notifications."
  >
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.email.heading") }}</CardTitle>
        <CardDescription>
          {{ $t("account.email.subheading") }}
        </CardDescription>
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
                  v-bind="field"
                />
                <FieldError v-if="errors.length" :errors />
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
