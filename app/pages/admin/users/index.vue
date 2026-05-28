<script setup lang="ts">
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

const { data, refresh, pending } = await useFetch<{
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
</script>

<template>
  <div class="space-y-6">
    <header class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-3xl font-semibold">{{ $t("admin.users.heading") }}</h1>
        <p class="text-muted-foreground mt-1">
          {{ $t("admin.users.subheading") }}
        </p>
      </div>
      <Input
        v-model="search"
        type="search"
        class="max-w-xs"
        :placeholder="$t('admin.users.searchPlaceholder')"
        @input="page = 1"
      />
    </header>

    <Card>
      <CardContent class="p-0 overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="border-b bg-muted/40">
            <tr class="text-left">
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.name") }}
              </th>
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.email") }}
              </th>
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.role") }}
              </th>
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.verified") }}
              </th>
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.status") }}
              </th>
              <th class="px-4 py-3 font-medium">
                {{ $t("admin.users.cols.created") }}
              </th>
              <th class="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in data?.rows ?? []"
              :key="row.id"
              class="border-b last:border-0 hover:bg-muted/30"
            >
              <td class="px-4 py-3 font-medium">{{ row.name }}</td>
              <td class="px-4 py-3 text-muted-foreground">{{ row.email }}</td>
              <td class="px-4 py-3">
                <span
                  :class="[
                    'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium',
                    row.role === 'admin'
                      ? 'bg-primary/10 text-primary'
                      : 'bg-muted text-muted-foreground',
                  ]"
                >
                  {{ row.role }}
                </span>
              </td>
              <td class="px-4 py-3">
                <Icon
                  v-if="row.emailVerified"
                  name="lucide:check"
                  class="size-4 text-green-600 dark:text-green-400"
                />
                <Icon
                  v-else
                  name="lucide:x"
                  class="size-4 text-muted-foreground"
                />
              </td>
              <td class="px-4 py-3">
                <span
                  v-if="row.bannedAt"
                  class="inline-flex items-center rounded-md bg-destructive/10 text-destructive px-2 py-0.5 text-xs font-medium"
                >
                  {{ $t("admin.users.banned") }}
                </span>
                <span v-else class="text-xs text-muted-foreground">
                  {{ $t("admin.users.active") }}
                </span>
              </td>
              <td class="px-4 py-3 text-muted-foreground text-xs">
                {{ new Date(row.createdAt).toLocaleDateString() }}
              </td>
              <td class="px-4 py-3 text-right">
                <Button as-child variant="ghost" size="sm">
                  <NuxtLink :to="localePath(`/admin/users/${row.id}`)">
                    <Icon name="lucide:pencil" class="size-4" />
                  </NuxtLink>
                </Button>
              </td>
            </tr>
            <tr v-if="!data?.rows?.length && !pending">
              <td
                colspan="7"
                class="px-4 py-12 text-center text-muted-foreground"
              >
                {{ $t("admin.users.empty") }}
              </td>
            </tr>
          </tbody>
        </table>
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
