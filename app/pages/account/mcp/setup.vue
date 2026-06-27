<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "MCP setup guide",
});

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
const claudeLocalConfig = `{
  "mcpServers": {
    "strapi": {
      "command": "/Users/christian/.nvm/versions/node/v24.13.0/bin/npx",
      "args": [
        "-y",
        "@bschauer/strapi-mcp-server@2.8.0"
      ]
    },
    "n8n-mcp": {
      "command": "npx",
      "args": [
        "-y",
        "supergateway",
        "--streamableHttp",
        "https://n8n.czpt.de/mcp-server/http",
        "--header",
        "authorization:Bearer <n8n-token>"
      ]
    }
  }
}`;
const customConfig = computed(
  () => `Name: rankheld
Transport: Streamable HTTP
URL: ${mcpUrl.value}
Authorization header: Bearer \${RANKHELD_MCP_TOKEN}`,
);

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
    title="MCP Setup Guide"
    description="Use OAuth where your MCP client supports it."
  >
    <div class="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>ChatGPT Apps</CardTitle>
          <CardDescription>
            Use OAuth with Dynamic Client Registration and public-client PKCE.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-3">
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <Field>
              <FieldLabel>Server URL</FieldLabel>
              <Input :model-value="mcpUrl" readonly />
            </Field>
            <Button variant="outline" @click="copyValue(mcpUrl)">
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              Copy
            </Button>
          </div>
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <Field>
              <FieldLabel>Authorization URL</FieldLabel>
              <Input :model-value="authorizeUrl" readonly />
            </Field>
            <Button variant="outline" @click="copyValue(authorizeUrl)">
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              Copy
            </Button>
          </div>
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <Field>
              <FieldLabel>Token URL</FieldLabel>
              <Input :model-value="tokenUrl" readonly />
            </Field>
            <Button variant="outline" @click="copyValue(tokenUrl)">
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              Copy
            </Button>
          </div>
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <Field>
              <FieldLabel>Registration URL</FieldLabel>
              <Input :model-value="registerUrl" readonly />
            </Field>
            <Button variant="outline" @click="copyValue(registerUrl)">
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              Copy
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Claude Code</CardTitle>
          <CardDescription>
            Add Rankheld as a remote HTTP MCP server with a fixed callback port.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre
            class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
          ><code>{{ claudeCommand }}</code></pre>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" @click="copyValue(claudeCommand)">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            Copy command
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Codex</CardTitle>
          <CardDescription>
            Add this to your trusted Codex config, then run
            <code>codex mcp login rankheld</code>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre
            class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
          ><code>{{ codexConfig }}</code></pre>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" @click="copyValue(codexConfig)">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            Copy config
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Claude Local Connect</CardTitle>
          <CardDescription>
            Use this local <code>mcpServers</code> config when Claude starts MCP
            servers as commands. Replace bearer placeholders only in your local
            config.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre
            class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
          ><code>{{ claudeLocalConfig }}</code></pre>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" @click="copyValue(claudeLocalConfig)">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            Copy config
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Custom MCP Client</CardTitle>
          <CardDescription>
            Use this fallback only for clients that do not expose an OAuth flow.
            OAuth-capable clients should use the endpoints above.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre
            class="overflow-x-auto rounded-md border border-border bg-secondary p-3 font-mono text-sm text-foreground"
          ><code>{{ customConfig }}</code></pre>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" @click="copyValue(customConfig)">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            Copy fields
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scopes</CardTitle>
          <CardDescription>
            Request the narrowest scopes your client needs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div class="flex flex-wrap gap-2">
            <span
              v-for="scope in scopes"
              :key="scope"
              class="rounded-full border border-border bg-secondary px-2.5 py-1 font-mono text-xs text-muted-foreground"
            >
              {{ scope }}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  </AppAccountSettingsShell>
</template>
