<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Authorize access",
});

const route = useRoute();

function queryString(key: string) {
  const value = route.query[key];
  return typeof value === "string" ? value : "";
}

const clientName = computed(
  () => queryString("client_name") || "Unknown application",
);
const verifiedOrigin = computed(() => queryString("verified_origin"));
const requestedScopes = computed(() =>
  queryString("scope").split(/\s+/).filter(Boolean),
);

const SCOPE_LABELS: Record<string, string> = {
  "rankheld:project:read": "Read your projects and SEO data",
  "rankheld:analysis:read": "Read Core Web Vitals and performance analysis",
  "rankheld:annotation:write": "Create and edit performance annotations",
  "rankheld:context:write": "Create and edit project agent context",
  "rankheld:keyword:write": "Create and edit keyword targets",
  "offline_access": "Stay connected between sessions",
};

function scopeLabel(scope: string) {
  return SCOPE_LABELS[scope] ?? scope;
}

const HIDDEN_FIELDS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
  "prompt",
] as const;
</script>

<template>
  <div class="mx-auto max-w-md py-12">
    <Card>
      <CardHeader>
        <CardTitle>Authorize access</CardTitle>
        <CardDescription>
          <span v-if="verifiedOrigin" class="text-foreground">
            Verified: {{ verifiedOrigin }}
          </span>
          <span v-else class="text-destructive">
            Unverified third-party application
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <strong class="text-foreground">{{ clientName }}</strong>
          wants to access your Rankheld account.
        </p>
        <div>
          <p
            class="mb-2 text-xs font-semibold uppercase text-muted-foreground"
          >
            This will allow it to:
          </p>
          <ul class="space-y-1 text-sm text-foreground">
            <li v-for="scope in requestedScopes" :key="scope">
              {{ scopeLabel(scope) }}
            </li>
          </ul>
        </div>
      </CardContent>
      <CardFooter>
        <form
          method="post"
          action="/api/oauth/consent"
          class="flex w-full justify-end gap-2"
        >
          <input
            v-for="field in HIDDEN_FIELDS"
            :key="field"
            type="hidden"
            :name="field"
            :value="queryString(field)"
          />
          <Button type="submit" name="decision" value="deny" variant="outline">
            Deny
          </Button>
          <Button type="submit" name="decision" value="approve">
            Allow
          </Button>
        </form>
      </CardFooter>
    </Card>
  </div>
</template>
