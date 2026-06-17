<script setup lang="ts">
import { z } from "zod";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Profile settings",
});

z.config({ jitless: true });

const { user, client, session } = useAuth();
const { $toast } = useNuxtApp();
const { t } = useI18n();

const profileSchema = toTypedSchema(
  z.object({ name: z.string().min(2).max(64) }),
);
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
      }) => Promise<{ error?: { message?: string } }>;
    }
  ).updateUser({ name: values.name });
  profileLoading.value = false;

  if (res?.error) {
    $toast.error(t("account.updateFailed"), {
      description: res.error.message ?? t("auth.errors.generic"),
    });
    return;
  }

  $toast.success(t("account.profileSaved"));
  await session.value.refetch?.();
});
</script>

<template>
  <AppAccountSettingsShell
    :title="$t('account.profile.heading')"
    :description="$t('account.profile.subheading')"
  >
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.profile.heading") }}</CardTitle>
        <CardDescription>
          {{ $t("account.profile.subheading") }}
        </CardDescription>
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
                  autocomplete="name"
                  v-bind="field"
                />
                <FieldError v-if="errors.length" :errors />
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
