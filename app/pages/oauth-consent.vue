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

// `client_name`/`verified_origin` must never be trusted from this page's own
// query string — anyone can craft a link to `/oauth-consent` with a
// self-registered malicious `client_id` plus forged `client_name`/
// `verified_origin` params to spoof the trust badge (see
// server/api/oauth/client-info.get.ts). Re-derive both server-side by
// `client_id`, which is safe to use as a lookup key since it's re-validated
// against the DB independently by POST /api/oauth/consent regardless of what
// this page displays.
const { data: clientInfo } = await useFetch<{
  clientName: string;
  verifiedOrigin: string | null;
  redirectHosts: string[];
}>("/api/oauth/client-info", {
  query: { client_id: queryString("client_id") },
});

const clientName = computed(
  () => clientInfo.value?.clientName || "Unknown application",
);
const verifiedOrigin = computed(() => clientInfo.value?.verifiedOrigin ?? "");
const requestedScopes = computed(() =>
  queryString("scope").split(/\s+/).filter(Boolean),
);

const SCOPE_LABELS: Record<string, string> = {
  "rankheld:project:read": "Read your projects and SEO data",
  "rankheld:analysis:read": "Read Core Web Vitals and performance analysis",
  "rankheld:analytics:read":
    "Read the analytics data of your projects (Google Analytics, Matomo, Plausible or Umami)",
  "rankheld:annotation:write":
    "Create and edit performance annotations and measures, including measures made from a page comparison gap",
  "rankheld:context:write": "Create and edit project agent context",
  "rankheld:keyword:write":
    "Create and edit keyword targets, add tracked SERP keywords, edit own profiles, start page comparisons and read their backlinks (provider costs)",
  "rankheld:indexing:write":
    "Ask Google about a page's index status and submit page URLs to search engines (uses the property's daily inspection quota)",
  "rankheld:admin":
    "Operator access: inspect and control job queues, schedules, task logs and system stats (destructive actions need a separate confirmation)",
  offline_access: "Stay connected between sessions",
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

async function submitConsent(decision: "approve" | "deny") {
  const body: Record<string, string> = { decision };
  for (const field of HIDDEN_FIELDS) body[field] = queryString(field);
  const res = await $fetch<{ redirect: string }>("/api/oauth/consent", {
    method: "POST",
    body,
    headers: { "X-Requested-With": "fetch" },
  });
  window.location.assign(res.redirect);
}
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
        <p
          v-if="clientInfo?.redirectHosts?.length"
          class="text-xs text-muted-foreground"
        >
          Returns to: {{ clientInfo.redirectHosts.join(", ") }}
        </p>
        <div>
          <p class="mb-2 text-xs font-semibold text-muted-foreground">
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
        <div class="flex w-full justify-end gap-2">
          <Button variant="outline" @click="submitConsent('deny')">
            Deny
          </Button>
          <Button @click="submitConsent('approve')"> Allow </Button>
        </div>
      </CardFooter>
    </Card>
  </div>
</template>
