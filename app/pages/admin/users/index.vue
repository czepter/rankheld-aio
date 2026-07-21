<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.users.title",
  description: "admin.users.description",
});

type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: "user" | "admin";
  bannedAt: number | null;
  createdAt: number;
};

const search = ref("");
const page = ref(1);
const pageSize = 20;
const localePath = useLocalePath();

const { data, pending } = await useFetch<{
  rows: AdminUser[];
  total: number;
}>("/api/admin/users", {
  query: {
    q: search,
    page,
    pageSize,
  },
});

const totalPages = computed(() =>
  data.value ? Math.max(1, Math.ceil(data.value.total / pageSize)) : 1,
);

const userRows = computed(() =>
  (data.value?.rows ?? []).map((row) => ({
    name: row.name,
    email: row.email,
    role: row.role,
    verified: row.emailVerified ? "Ja" : "Nein",
    status: row.bannedAt ? "Gesperrt" : "Aktiv",
    created: new Date(row.createdAt).toLocaleDateString(),
    action: "Bearbeiten",
    to: localePath(`/admin/users/${row.id}`),
  })),
);

const userColumns = [
  { key: "name", label: "Name" },
  { key: "email", label: "E-Mail" },
  { key: "role", label: "Rolle" },
  { key: "verified", label: "Verifiziert" },
  { key: "status", label: "Status", align: "left" as const },
  { key: "created", label: "Erstellt", align: "right" as const },
  { key: "action", label: "Aktion", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;
</script>

<template>
  <div class="space-y-6">
    <header
      class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
    >
      <div>
        <h1 class="text-3xl font-semibold">{{ $t("admin.users.heading") }}</h1>
        <p class="text-muted-foreground mt-1">
          {{ $t("admin.users.subheading") }}
        </p>
      </div>
      <Input
        v-model="search"
        type="search"
        class="w-full lg:max-w-xs"
        :placeholder="$t('admin.users.searchPlaceholder')"
        @input="page = 1"
      />
    </header>

    <Card>
      <CardContent class="p-0 overflow-x-auto">
        <AppPrototypeDataTable
          :columns="userColumns"
          :rows="userRows"
          :row-to="rowDestination"
          empty-text="Keine Benutzer gefunden."
        />
      </CardContent>
    </Card>

    <div class="flex items-center justify-between text-sm">
      <p class="text-muted-foreground">
        {{
          $t("admin.users.pageOf", {
            page,
            totalPages,
            total: data?.total ?? 0,
          })
        }}
      </p>
      <div class="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          :disabled="page <= 1"
          @click="page = Math.max(1, page - 1)"
        >
          <Icon name="lucide:chevron-left" class="size-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          :disabled="page >= totalPages"
          @click="page = Math.min(totalPages, page + 1)"
        >
          <Icon name="lucide:chevron-right" class="size-4" />
        </Button>
      </div>
    </div>
  </div>
</template>
