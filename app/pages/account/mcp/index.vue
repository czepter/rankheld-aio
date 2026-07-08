<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "MCP access",
});

const localePath = useLocalePath();
const { $toast } = useNuxtApp();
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
  "rankheld:annotation:write",
  "rankheld:context:write",
  "rankheld:keyword:write",
  "offline_access",
];

const copyValue = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    $toast.success("Copied");
  } catch {
    $toast.error("Copy failed");
  }
};

type ConnectedClient = {
  id: number;
  clientId: string;
  clientName: string;
  verifiedOrigin: string | null;
  scope: string;
  createdAt: string;
};

const { data: consentsData, refresh: refreshConsents } = await useFetch<{
  consents: ConnectedClient[];
}>("/api/account/mcp/consents");

const revokingId = ref<number | null>(null);

const revokeConsent = async (id: number) => {
  revokingId.value = id;
  try {
    await $fetch(`/api/account/mcp/consents/${id}`, { method: "DELETE" });
    await refreshConsents();
    $toast.success("Access revoked");
  } catch {
    $toast.error("Failed to revoke access");
  } finally {
    revokingId.value = null;
  }
};
</script>

<template>
  <AppAccountSettingsShell
    title="MCP Access"
    description="Connect Rankheld to OAuth-capable MCP clients."
  >
    <div class="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>OAuth-ready MCP server</CardTitle>
          <CardDescription>
            Rankheld exposes a protected Streamable HTTP MCP server with Dynamic
            Client Registration and PKCE.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-4">
          <div class="grid gap-3">
            <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
              <Field>
                <FieldLabel for="mcp-server-url">Server URL</FieldLabel>
                <Input id="mcp-server-url" :model-value="mcpUrl" readonly />
              </Field>
              <Button variant="outline" @click="copyValue(mcpUrl)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                Copy
              </Button>
            </div>
            <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
              <Field>
                <FieldLabel for="mcp-authorize-url">
                  Authorization URL
                </FieldLabel>
                <Input
                  id="mcp-authorize-url"
                  :model-value="authorizeUrl"
                  readonly
                />
              </Field>
              <Button variant="outline" @click="copyValue(authorizeUrl)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                Copy
              </Button>
            </div>
            <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
              <Field>
                <FieldLabel for="mcp-token-url">Token URL</FieldLabel>
                <Input id="mcp-token-url" :model-value="tokenUrl" readonly />
              </Field>
              <Button variant="outline" @click="copyValue(tokenUrl)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                Copy
              </Button>
            </div>
            <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
              <Field>
                <FieldLabel for="mcp-register-url">Registration URL</FieldLabel>
                <Input
                  id="mcp-register-url"
                  :model-value="registerUrl"
                  readonly
                />
              </Field>
              <Button variant="outline" @click="copyValue(registerUrl)">
                <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
                Copy
              </Button>
            </div>
          </div>

          <div>
            <p
              class="mb-2 text-xs font-semibold uppercase text-muted-foreground"
            >
              Available scopes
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
        <CardFooter class="justify-end">
          <Button as-child>
            <NuxtLink :to="localePath('/account/mcp/setup')">
              <Icon name="lucide:book-open" class="size-4" aria-hidden="true" />
              Setup guide
            </NuxtLink>
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connected clients</CardTitle>
          <CardDescription>
            Apps you've granted access to your Rankheld account.
          </CardDescription>
        </CardHeader>
        <CardContent
          v-if="!consentsData?.consents.length"
          class="text-sm text-muted-foreground"
        >
          No connected clients yet.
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
                <span v-if="consent.verifiedOrigin">
                  Verified: {{ consent.verifiedOrigin }}
                </span>
                <span v-else>Unverified third-party application</span>
              </p>
            </div>
            <Button
              variant="outline"
              :loading="revokingId === consent.id"
              @click="revokeConsent(consent.id)"
            >
              Revoke
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  </AppAccountSettingsShell>
</template>
