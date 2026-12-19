<script setup lang="ts">
import { DETAIL_TABLE_CLASS } from "~~/shared/utils/detail-format";
import { apiKeyExpiry, apiKeyHintLabel } from "~/utils/mcp-api-keys";
import type {
  McpApiKey,
  McpApiKeyListResponse,
} from "~~/shared/utils/mcp-api-keys";

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();

const { data, error, refresh } = useFetch<McpApiKeyListResponse>(
  "/api/account/mcp/keys",
  { lazy: true, server: false },
);

const rows = computed(() => {
  const now = new Date();
  return data.value?.keys.map((key) => ({
    ...key,
    expiry: apiKeyExpiry(key, now),
  }));
});

const revokingId = ref<string | null>(null);

async function revoke(id: string) {
  revokingId.value = id;
  try {
    await $fetch(`/api/account/mcp/keys/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    await refresh();
    $toast.success(t("account.mcp.revoked"));
  } catch {
    $toast.error(t("account.mcp.revokeFailed"));
  } finally {
    revokingId.value = null;
  }
}

const formatDay = (value: string) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(
    new Date(value),
  );
const formatMoment = (value: string) =>
  new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

const projectNames = (key: McpApiKey) => {
  if (key.allProjects) return t("account.mcp.apiKeys.allProjects");
  return (
    key.projects.map((project) => project.name).join(", ") ||
    t("account.mcp.apiKeys.noProjects")
  );
};

const scopeSummary = (scopes: string[]) =>
  `${t("account.mcp.scopeCount", { count: scopes.length }, scopes.length)}: ${scopes.join(", ")}`;
</script>

<template>
  <Card>
    <CardHeader class="flex flex-row flex-wrap items-center justify-between">
      <CardTitle>{{ $t("account.mcp.apiKeys.title") }}</CardTitle>
      <AppMcpApiKeyCreateDialog @created="refresh()" />
    </CardHeader>

    <CardContent v-if="error" class="flex flex-wrap items-center gap-3">
      <p class="text-sm text-destructive" role="alert">
        {{ $t("account.mcp.apiKeys.loadFailed") }}
      </p>
      <Button variant="outline" size="sm" @click="refresh()">
        {{ $t("account.mcp.apiKeys.retry") }}
      </Button>
    </CardContent>
    <CardContent v-else-if="!rows">
      <Spinner class="size-5" />
    </CardContent>
    <CardContent
      v-else-if="rows.length === 0"
      class="text-sm text-muted-foreground"
    >
      {{ $t("account.mcp.apiKeys.empty") }}
    </CardContent>
    <CardContent v-else>
      <AppTableScroll :label="$t('account.mcp.apiKeys.title')">
        <table :class="[DETAIL_TABLE_CLASS, '[&_td]:px-2 [&_th]:px-2']">
          <thead>
            <tr>
              <th>{{ $t("account.mcp.apiKeys.columns.name") }}</th>
              <th>{{ $t("account.mcp.apiKeys.columns.projects") }}</th>
              <th>{{ $t("account.mcp.apiKeys.columns.scopes") }}</th>
              <th>{{ $t("account.mcp.apiKeys.columns.lastUsed") }}</th>
              <th>{{ $t("account.mcp.apiKeys.columns.expires") }}</th>
              <th>
                <span class="sr-only">
                  {{ $t("account.mcp.apiKeys.columns.actions") }}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="key in rows" :key="key.id">
              <td>
                <span
                  class="block max-w-[180px] truncate font-medium"
                  :title="key.name"
                >
                  {{ key.name }}
                </span>
                <code class="font-mono text-xs text-muted-foreground">
                  {{ apiKeyHintLabel(key.keyHint) }}
                </code>
              </td>
              <td>
                <span
                  class="block max-w-[160px] truncate"
                  :title="projectNames(key)"
                >
                  {{ projectNames(key) }}
                </span>
              </td>
              <td>
                <Popover>
                  <PopoverTrigger as-child>
                    <button
                      type="button"
                      class="min-w-6 cursor-pointer rounded-sm text-left underline decoration-dotted underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
                      :title="key.scopes.join(', ')"
                      :aria-label="scopeSummary(key.scopes)"
                    >
                      {{ key.scopes.length }}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent class="w-auto p-3">
                    <ul class="space-y-1 font-mono text-xs">
                      <li v-for="scope in key.scopes" :key="scope">
                        {{ scope }}
                      </li>
                    </ul>
                  </PopoverContent>
                </Popover>
              </td>
              <td>
                {{
                  key.lastUsedAt
                    ? formatMoment(key.lastUsedAt)
                    : $t("account.mcp.apiKeys.never")
                }}
              </td>
              <td>
                <span
                  v-if="key.expiry.state !== 'ok'"
                  :title="formatDay(key.expiresAt)"
                >
                  <RhChip
                    :tone="key.expiry.state === 'expired' ? 'bad' : 'warn'"
                  >
                    {{
                      key.expiry.state === "expired"
                        ? $t("account.mcp.apiKeys.expired")
                        : $t(
                            "account.mcp.apiKeys.expiresIn",
                            { count: key.expiry.days },
                            key.expiry.days,
                          )
                    }}
                  </RhChip>
                  <span class="sr-only">{{ formatDay(key.expiresAt) }}</span>
                </span>
                <template v-else>{{ formatDay(key.expiresAt) }}</template>
              </td>
              <td class="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  :loading="revokingId === key.id"
                  :aria-label="
                    $t('account.mcp.apiKeys.revokeNamed', { name: key.name })
                  "
                  @click="revoke(key.id)"
                >
                  {{ $t("account.mcp.revoke") }}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </AppTableScroll>
    </CardContent>
  </Card>
</template>
