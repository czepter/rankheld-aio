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
            Active MCP client listing and per-client revocation will appear here
            after an account-facing consent API exists.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  </AppAccountSettingsShell>
</template>
