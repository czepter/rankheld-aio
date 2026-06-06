<script setup lang="ts">
import { z } from "zod";

definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.user.title",
  description: "admin.user.description",
});

z.config({ jitless: true });

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();
const id = route.params.id as string;

type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: "user" | "admin";
  bannedAt: number | null;
  createdAt: number;
};

const { data, refresh } = await useFetch<AdminUser>(`/api/admin/users/${id}`);

const schema = toTypedSchema(
  z.object({
    name: z.string().min(2).max(64),
    email: z.string().email(),
    role: z.enum(["user", "admin"]),
  }),
);
const { handleSubmit } = useForm({
  validationSchema: schema,
  initialValues: {
    name: data.value?.name ?? "",
    email: data.value?.email ?? "",
    role: data.value?.role ?? "user",
  },
});
watch(data, (v) => {
  if (!v) return;
  // Re-seed form values when fresh data lands.
});

const saving = ref(false);
const onSave = handleSubmit(async (values) => {
  saving.value = true;
  await $fetch(`/api/admin/users/${id}`, {
    method: "PATCH",
    body: values,
  })
    .then(() => {
      $toast.success(t("admin.user.saved"));
      refresh();
    })
    .catch((err) => {
      $toast.error(t("admin.user.saveFailed"), {
        description: err.statusMessage ?? err.message,
      });
    });
  saving.value = false;
});

const banning = ref(false);
const toggleBan = async () => {
  banning.value = true;
  const action = data.value?.bannedAt ? "unban" : "ban";
  await $fetch(`/api/admin/users/${id}`, {
    method: "PATCH",
    body: { [action]: true },
  })
    .then(() => {
      $toast.success(
        action === "ban" ? t("admin.user.banned") : t("admin.user.unbanned"),
      );
      refresh();
    })
    .catch((err) => {
      $toast.error(t("admin.user.banFailed"), {
        description: err.statusMessage ?? err.message,
      });
    });
  banning.value = false;
};

const deleting = ref(false);
const onDelete = async () => {
  if (!confirm(t("admin.user.confirmDelete"))) return;
  deleting.value = true;
  await $fetch(`/api/admin/users/${id}`, { method: "DELETE" })
    .then(() => {
      $toast.success(t("admin.user.deleted"));
      router.push(localePath("/admin/users"));
    })
    .catch((err) => {
      $toast.error(t("admin.user.deleteFailed"), {
        description: err.statusMessage ?? err.message,
      });
      deleting.value = false;
    });
};
</script>

<template>
  <div class="space-y-6 max-w-2xl">
    <header class="flex items-center gap-3">
      <Button as-child variant="ghost" size="icon">
        <NuxtLink :to="localePath('/admin/users')">
          <Icon name="lucide:arrow-left" />
        </NuxtLink>
      </Button>
      <div>
        <h1 class="text-2xl font-semibold">{{ data?.name }}</h1>
        <p class="text-muted-foreground text-sm">{{ data?.email }}</p>
      </div>
    </header>

    <Card>
      <CardHeader>
        <CardTitle>{{ $t("admin.user.profile.heading") }}</CardTitle>
        <CardDescription>{{
          $t("admin.user.profile.subheading")
        }}</CardDescription>
      </CardHeader>
      <CardContent>
        <form id="admin-user-form" @submit="onSave">
          <FieldGroup>
            <VeeField v-slot="{ field, errors }" name="name">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="user-name">{{
                  $t("auth.fields.name")
                }}</FieldLabel>
                <Input
                  id="user-name"
                  :aria-invalid="!!errors.length"
                  v-bind="field"
                />
                <FieldError v-if="errors.length" :errors />
              </Field>
            </VeeField>
            <VeeField v-slot="{ field, errors }" name="email">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="user-email">{{
                  $t("auth.fields.email")
                }}</FieldLabel>
                <Input
                  id="user-email"
                  type="email"
                  :aria-invalid="!!errors.length"
                  v-bind="field"
                />
                <FieldError v-if="errors.length" :errors />
              </Field>
            </VeeField>
            <VeeField v-slot="{ field, errors, value }" name="role">
              <Field :data-invalid="!!errors.length">
                <FieldLabel for="user-role">{{
                  $t("admin.users.cols.role")
                }}</FieldLabel>
                <Select
                  :model-value="value"
                  @update:model-value="field.onChange(String($event))"
                >
                  <SelectTrigger
                    id="user-role"
                    class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start">
                    <SelectItem value="user">user</SelectItem>
                    <SelectItem value="admin">admin</SelectItem>
                  </SelectContent>
                </Select>
                <FieldError v-if="errors.length" :errors />
              </Field>
            </VeeField>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter>
        <Button type="submit" form="admin-user-form" :loading="saving">
          {{ $t("admin.user.save") }}
        </Button>
      </CardFooter>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>{{ $t("admin.user.danger.heading") }}</CardTitle>
        <CardDescription>{{
          $t("admin.user.danger.subheading")
        }}</CardDescription>
      </CardHeader>
      <CardContent class="space-y-3">
        <div class="flex items-center justify-between gap-4">
          <div>
            <p class="font-medium text-sm">
              {{
                data?.bannedAt
                  ? $t("admin.user.unbanLabel")
                  : $t("admin.user.banLabel")
              }}
            </p>
            <p class="text-xs text-muted-foreground">
              {{
                data?.bannedAt
                  ? $t("admin.user.unbanHelp")
                  : $t("admin.user.banHelp")
              }}
            </p>
          </div>
          <Button variant="outline" :loading="banning" @click="toggleBan">
            {{ data?.bannedAt ? $t("admin.user.unban") : $t("admin.user.ban") }}
          </Button>
        </div>
        <div class="flex items-center justify-between gap-4 pt-3 border-t">
          <div>
            <p class="font-medium text-sm text-destructive">
              {{ $t("admin.user.deleteLabel") }}
            </p>
            <p class="text-xs text-muted-foreground">
              {{ $t("admin.user.deleteHelp") }}
            </p>
          </div>
          <Button variant="destructive" :loading="deleting" @click="onDelete">
            {{ $t("admin.user.delete") }}
          </Button>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
