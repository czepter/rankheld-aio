<script setup lang="ts">
import { z } from "zod";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.title",
  description: "account.description",
});

z.config({ jitless: true });

const { user, signOut, client, session } = useAuth();
const router = useRouter();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();

// --- profile (name) ----------------------------------------------------------
const profileSchema = toTypedSchema(
  z.object({ name: z.string().min(2).max(64) }),
);
const profileForm = useForm({
  validationSchema: profileSchema,
  initialValues: { name: user.value?.name ?? "" },
});
watch(user, (u) => {
  if (u) profileForm.setFieldValue("name", u.name);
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

// --- email change ------------------------------------------------------------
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
    callbackURL: `${window.location.origin}${localePath("/account")}`,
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

// --- password change ---------------------------------------------------------
const pwSchema = toTypedSchema(
  z
    .object({
      currentPassword: z.string().min(8),
      newPassword: z.string().min(8).max(128),
      confirm: z.string().min(8).max(128),
    })
    .refine((d) => d.newPassword === d.confirm, {
      message: "passwords don't match",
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
      }) => Promise<{ error?: { message?: string } }>;
    }
  ).changePassword?.({
    currentPassword: values.currentPassword,
    newPassword: values.newPassword,
    revokeOtherSessions: true,
  });
  pwLoading.value = false;
  if (res?.error) {
    $toast.error(t("account.passwordChangeFailed"), {
      description: res.error.message ?? t("auth.errors.generic"),
    });
    return;
  }
  $toast.success(t("account.passwordChanged"));
  pwForm.resetForm();
});

// --- sign out ----------------------------------------------------------------
const onSignOut = async () => {
  await signOut();
  await router.push(localePath("/"));
};
</script>

<template>
  <div class="p-6 max-w-2xl">
    <header
      class="flex items-center justify-between border-b border-border pb-5"
    >
      <div>
        <h1 class="text-lg font-bold tracking-tight">
          {{ $t("account.heading") }}
        </h1>
        <p class="text-sm text-muted-foreground mt-0.5">
          {{ user?.email }}
        </p>
      </div>
      <Button variant="outline" size="sm" @click="onSignOut">
        <Icon name="lucide:log-out" />
        {{ $t("account.signOut") }}
      </Button>
    </header>

    <div class="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.profile.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.profile.subheading")
          }}</CardDescription>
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
                    v-bind="field"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            form="account-profile-form"
            :loading="profileLoading"
          >
            {{ $t("account.saveChanges") }}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.email.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.email.subheading")
          }}</CardDescription>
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
        <CardFooter>
          <Button
            type="submit"
            form="account-email-form"
            :loading="emailLoading"
          >
            {{ $t("account.email.submit") }}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.password.heading") }}</CardTitle>
          <CardDescription>{{
            $t("account.password.subheading")
          }}</CardDescription>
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
                    v-bind="field"
                  />
                  <FieldError v-if="errors.length" :errors />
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
                    v-bind="field"
                  />
                  <FieldError v-if="errors.length" :errors />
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
                    v-bind="field"
                  />
                  <FieldError v-if="errors.length" :errors />
                </Field>
              </VeeField>
            </FieldGroup>
          </form>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            form="account-password-form"
            :loading="pwLoading"
          >
            {{ $t("account.password.submit") }}
          </Button>
        </CardFooter>
      </Card>
    </div>
  </div>
</template>
