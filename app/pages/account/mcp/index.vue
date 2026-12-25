<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.mcp.heading",
});

const { $toast } = useNuxtApp();
const { t, locale } = useI18n();
const requestUrl = useRequestURL();

const origin = ref(requestUrl.origin);

onMounted(() => {
  origin.value = window.location.origin;
});

const mcpUrl = computed(() => `${origin.value}/api/mcp`);
const authorizeUrl = computed(() => `${origin.value}/api/oauth/authorize`);
const tokenUrl = computed(() => `${origin.value}/api/oauth/token`);
const registerUrl = computed(() => `${origin.value}/api/oauth/register`);

const scopes = [
  "rankheld:project:read",
  "rankheld:analysis:read",
  "rankheld:analytics:read",
  "rankheld:annotation:write",
  "rankheld:context:write",
  "rankheld:keyword:write",
  "rankheld:indexing:write",
  "offline_access",
];
const scopeToml = computed(() =>
  scopes.map((scope) => `  "${scope}",`).join("\n"),
);
const codexConfig = computed(
  () => `mcp_oauth_callback_port = 5555

[mcp_servers.rankheld]
url = "${mcpUrl.value}"
oauth_resource = "${mcpUrl.value}"
scopes = [
${scopeToml.value}
]`,
);
const claudeCommand = computed(
  () =>
    `claude mcp add --transport http --callback-port 8080 rankheld ${mcpUrl.value}`,
);
const customConfig = computed(
  () => `Name: rankheld
Transport: Streamable HTTP
URL: ${mcpUrl.value}
Authorization header: Bearer \${RANKHELD_MCP_TOKEN}`,
);

const oauthUrls = computed(() => [
  {
    id: "authorize",
    label: t("account.mcp.authorizeUrl"),
    value: authorizeUrl.value,
  },
  { id: "token", label: t("account.mcp.tokenUrl"), value: tokenUrl.value },
  {
    id: "register",
    label: t("account.mcp.registerUrl"),
    value: registerUrl.value,
  },
]);

const copyValue = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    $toast.success(t("account.mcp.copied"));
  } catch {
    $toast.error(t("account.mcp.copyFailed"));
  }
};

type ConnectedClient = {
  id: number;
  clientId: string;
  clientName: string;
  verifiedOrigin: string | null;
  scope: string;
  editableScopes: string[];
  createdAt: string;
};

const { data: consentsData, refresh: refreshConsents } = await useFetch<{
  consents: ConnectedClient[];
}>("/api/account/mcp/consents");

const scopeCount = (scope: string) => scope.split(/\s+/).filter(Boolean).length;

const formatDate = (value: string) =>
  new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

const revokingId = ref<number | null>(null);

const revokeConsent = async (id: number) => {
  revokingId.value = id;
  try {
    await $fetch(`/api/account/mcp/consents/${id}`, { method: "DELETE" });
    await refreshConsents();
    $toast.success(t("account.mcp.revoked"));
  } catch {
    $toast.error(t("account.mcp.revokeFailed"));
  } finally {
    revokingId.value = null;
  }
};
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.mcp.heading')">
    <div class="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.mcp.server") }}</CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <Field>
              <FieldLabel for="mcp-server-url">
                {{ $t("account.mcp.serverUrl") }}
              </FieldLabel>
              <Input id="mcp-server-url" :model-value="mcpUrl" readonly />
            </Field>
            <Button variant="outline" @click="copyValue(mcpUrl)">
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              {{ $t("account.mcp.copy") }}
            </Button>
          </div>

          <div>
            <p class="mb-2 text-xs font-semibold text-muted-foreground">
              {{ $t("account.mcp.scopes") }}
            </p>
            <div class="flex flex-wrap gap-2">
              <span
                v-for="scope in scopes"
                :key="scope"
                class="rounded-full border border-border bg-secondary px-2.5 py-1 font-mono text-xs text-muted-foreground"
              >
                {{ scope }}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.mcp.setup") }}</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs default-value="claude-code">
            <TabsList>
              <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
              <TabsTrigger value="codex">Codex</TabsTrigger>
              <TabsTrigger value="chatgpt">ChatGPT Apps</TabsTrigger>
              <TabsTrigger value="custom">
                {{ $t("account.mcp.customTab") }}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="claude-code">
              <pre
                class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
              ><code>{{ claudeCommand }}</code></pre>
              <Button variant="outline" @click="copyValue(claudeCommand)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                {{ $t("account.mcp.copyCommand") }}
              </Button>
            </TabsContent>

            <TabsContent value="codex">
              <p class="text-sm text-muted-foreground">
                {{ $t("account.mcp.codexHint") }}
                <code class="font-mono text-foreground">
                  codex mcp login rankheld
                </code>
              </p>
              <pre
                class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
              ><code>{{ codexConfig }}</code></pre>
              <Button variant="outline" @click="copyValue(codexConfig)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                {{ $t("account.mcp.copyConfig") }}
              </Button>
            </TabsContent>

            <TabsContent value="chatgpt">
              <p class="text-sm text-muted-foreground">
                {{ $t("account.mcp.oauthHint") }}
              </p>
              <div
                v-for="item in oauthUrls"
                :key="item.id"
                class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end"
              >
                <Field>
                  <FieldLabel :for="`mcp-${item.id}-url`">
                    {{ item.label }}
                  </FieldLabel>
                  <Input
                    :id="`mcp-${item.id}-url`"
                    :model-value="item.value"
                    readonly
                  />
                </Field>
                <Button variant="outline" @click="copyValue(item.value)">
                  <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                  {{ $t("account.mcp.copy") }}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="custom">
              <p class="text-sm text-muted-foreground">
                {{ $t("account.mcp.customHint") }}
              </p>
              <pre
                class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
              ><code>{{ customConfig }}</code></pre>
              <Button variant="outline" @click="copyValue(customConfig)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                {{ $t("account.mcp.copyFields") }}
              </Button>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{{ $t("account.mcp.clients") }}</CardTitle>
        </CardHeader>
        <CardContent
          v-if="!consentsData?.consents.length"
          class="text-sm text-muted-foreground"
        >
          {{ $t("account.mcp.noClients") }}
        </CardContent>
        <CardContent v-else class="space-y-3">
          <div
            v-for="consent in consentsData.consents"
            :key="consent.id"
            class="flex items-center justify-between gap-3 rounded-md border border-border p-3"
          >
            <div class="min-w-0">
              <p class="text-sm font-medium text-foreground">
                {{ consent.clientName }}
              </p>
              <p class="text-xs text-muted-foreground">
                {{
                  consent.verifiedOrigin
                    ? $t("account.mcp.verified", {
                        origin: consent.verifiedOrigin,
                      })
                    : $t("account.mcp.unverified")
                }}
              </p>
              <p
                class="text-xs text-muted-foreground"
                :title="consent.scope.split(/\s+/).join(', ')"
              >
                {{
                  $t("account.mcp.connectedOn", {
                    date: formatDate(consent.createdAt),
                  })
                }}
                ·
                {{
                  $t(
                    "account.mcp.scopeCount",
                    { count: scopeCount(consent.scope) },
                    scopeCount(consent.scope),
                  )
                }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <AppMcpConsentScopesDialog
                v-if="consent.editableScopes.length > 1"
                :consent-id="consent.id"
                :client-name="consent.clientName"
                :scope="consent.scope"
                :editable-scopes="consent.editableScopes"
                @saved="refreshConsents()"
              />
              <Button
                variant="outline"
                :loading="revokingId === consent.id"
                @click="revokeConsent(consent.id)"
              >
                {{ $t("account.mcp.revoke") }}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <AppMcpApiKeys />
    </div>
  </AppAccountSettingsShell>
</template>
