<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.settings.title",
  description: "admin.settings.description",
});

const { t } = useI18n();
const { $toast } = useNuxtApp();
const runningPageChecks = ref(false);

type AdminMcpStatus = {
  configured: boolean;
  endpoint: string;
  tools: Array<{ name: string; description: string; destructive: boolean }>;
};

const { data: mcpStatus } = await useFetch<AdminMcpStatus>(
  "/api/admin/mcp-status",
);

// Server-rendered, this is the request origin; after hydration it is the
// address the operator actually has in their browser bar, which is what they
// need to paste into an MCP client.
const requestUrl = useRequestURL();
const origin = ref(requestUrl.origin);
onMounted(() => {
  origin.value = window.location.origin;
});

const mcpUrl = computed(
  () => `${origin.value}${mcpStatus.value?.endpoint ?? "/api/admin/mcp"}`,
);

async function copyMcpUrl() {
  try {
    await navigator.clipboard.writeText(mcpUrl.value);
    $toast.success(t("admin.settings.mcp.copied"));
  } catch {
    $toast.error(t("admin.settings.mcp.copyFailed"));
  }
}

async function runPageStatusChecks() {
  runningPageChecks.value = true;

  try {
    const result = await $fetch<{ queuedPages: number }>(
      "/api/admin/page-status-checks",
      { method: "POST" },
    );

    $toast.success(
      t("admin.settings.commands.pageStatusChecks.success", {
        count: result.queuedPages,
      }),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : t("auth.errors.generic");
    $toast.error(t("admin.settings.commands.pageStatusChecks.failed"), {
      description: message,
    });
  } finally {
    runningPageChecks.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-3xl font-semibold">{{ $t("admin.settings.heading") }}</h1>
      <p class="text-muted-foreground mt-1">
        {{ $t("admin.settings.subheading") }}
      </p>
    </header>
    <Card>
      <CardHeader>
        <CardTitle>
          {{ $t("admin.settings.commands.pageStatusChecks.heading") }}
        </CardTitle>
        <CardDescription>
          {{ $t("admin.settings.commands.pageStatusChecks.body") }}
        </CardDescription>
      </CardHeader>
      <CardFooter>
        <Button :loading="runningPageChecks" @click="runPageStatusChecks">
          {{ $t("admin.settings.commands.pageStatusChecks.run") }}
        </Button>
      </CardFooter>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle class="flex items-center gap-2">
          {{ $t("admin.settings.mcp.heading") }}
          <span
            class="rounded-full border px-2 py-0.5 text-xs font-medium"
            :class="
              mcpStatus?.configured
                ? 'border-emerald-600/40 text-emerald-600 dark:text-emerald-400'
                : 'border-amber-600/40 text-amber-600 dark:text-amber-400'
            "
          >
            {{
              mcpStatus?.configured
                ? $t("admin.settings.mcp.status.configured")
                : $t("admin.settings.mcp.status.notConfigured")
            }}
          </span>
        </CardTitle>
        <CardDescription>
          {{ $t("admin.settings.mcp.body") }}
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
          <Field>
            <FieldLabel for="admin-mcp-url">
              {{ $t("admin.settings.mcp.serverUrl") }}
            </FieldLabel>
            <Input id="admin-mcp-url" :model-value="mcpUrl" readonly />
          </Field>
          <Button variant="outline" @click="copyMcpUrl">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            {{ $t("admin.settings.mcp.copy") }}
          </Button>
        </div>

        <p class="text-muted-foreground text-sm">
          {{ $t("admin.settings.mcp.authHint") }}
          <code class="bg-muted rounded px-1 py-0.5 font-mono text-xs">
            Authorization: Bearer $ADMIN_MCP_TOKEN
          </code>
        </p>

        <p class="text-muted-foreground text-sm">
          {{ $t("admin.settings.mcp.oauthHint") }}
        </p>

        <p
          v-if="!mcpStatus?.configured"
          class="text-sm text-amber-600 dark:text-amber-400"
        >
          {{ $t("admin.settings.mcp.unconfiguredHint") }}
        </p>

        <div v-if="mcpStatus?.tools.length">
          <p class="text-muted-foreground mb-2 text-xs font-semibold uppercase">
            {{
              $t("admin.settings.mcp.toolsHeading", {
                count: mcpStatus.tools.length,
              })
            }}
          </p>
          <ul class="space-y-2">
            <li
              v-for="tool in mcpStatus.tools"
              :key="tool.name"
              class="border-border flex flex-col gap-1 rounded-md border p-3"
            >
              <div class="flex items-center gap-2">
                <span class="font-mono text-sm">{{ tool.name }}</span>
                <span
                  v-if="tool.destructive"
                  class="rounded-full border border-destructive/40 px-2 py-0.5 text-[11px] font-medium text-destructive"
                >
                  {{ $t("admin.settings.mcp.destructive") }}
                </span>
              </div>
              <p class="text-muted-foreground text-xs">
                {{ tool.description }}
              </p>
            </li>
          </ul>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
