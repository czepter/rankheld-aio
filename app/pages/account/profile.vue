<script setup lang="ts">
import { z } from "zod";

import { authErrorKey, type AuthErrorLike } from "~/utils/auth-error";
import { nameField } from "~/utils/auth-schemas";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.profile.pageTitle",
});

z.config({ jitless: true });

const { user, client, session } = useAuth();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const profileSchema = toTypedSchema(z.object({ name: nameField(t) }));
const profileForm = useForm({
  validationSchema: profileSchema,
  initialValues: { name: user.value?.name ?? "" },
});

watch(user, (currentUser) => {
  if (currentUser) profileForm.setFieldValue("name", currentUser.name);
});

const profileLoading = ref(false);
const submitProfile = profileForm.handleSubmit(async (values) => {
  profileLoading.value = true;
  const res = await (
    client as unknown as {
      updateUser: (args: {
        name: string;
      }) => Promise<{ error?: AuthErrorLike }>;
    }
  ).updateUser({ name: values.name });
  profileLoading.value = false;

  if (res?.error) {
    $toast.error(t("account.updateFailed"), {
      description: t(authErrorKey(res.error, "updateUser")),
    });
    return;
  }

  $toast.success(t("account.profileSaved"));
  await session.value.refetch?.();
});
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.profile.heading')">
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.profile.heading") }}</CardTitle>
      </CardHeader>
      <CardContent>
        <form id="account-profile-form" @submit="submitProfile">
          <FieldGroup>
            <VeeField v-slot="{ field, errors }" name="name">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="account-name">
                  {{ $t("auth.fields.name") }}
                </FieldLabel>
                <Input
                  id="account-name"
                  :aria-invalid="!!errors.length"
                  :aria-describedby="
                    errors.length ? 'account-name-error' : undefined
                  "
                  autocomplete="name"
                  v-bind="field"
                />
                <FieldError
                  v-if="errors.length"
                  id="account-name-error"
                  :errors
                />
              </Field>
            </VeeField>
            <Field>
              <FieldLabel for="account-email-current">
                {{ $t("account.email.heading") }}
              </FieldLabel>
              <Input
                id="account-email-current"
                :model-value="user?.email ?? ''"
                readonly
              />
              <FieldDescription>
                {{ $t("account.profile.emailManaged") }}
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter class="justify-end">
        <Button
          type="submit"
          form="account-profile-form"
          :loading="profileLoading"
        >
          {{ $t("account.saveChanges") }}
        </Button>
      </CardFooter>
    </Card>
  </AppAccountSettingsShell>
</template>
