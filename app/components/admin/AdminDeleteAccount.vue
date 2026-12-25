<script setup lang="ts">
/* The row in the danger card that deletes a whole account: what gets lost, the
   typed e-mail address as confirmation, then the progress of the run. */

type Impact = {
  projects: number;
  keywords: number;
  connections: {
    searchConsole: number;
    analytics: number;
    bing: number;
    analyticsTokens: number;
  };
  memberships: number;
  apiKeys: number;
};
type Deletion = {
  status: "pending" | "running" | "failed" | "done";
  step: string | null;
  projectsTotal: number | null;
  projectsDeleted: number;
  googleRevoked: number;
  googleRevokeFailed: number;
  lastError: string | null;
  requestedAt: number;
  finishedAt: number | null;
};
type State = { impact: Impact | null; deletion: Deletion | null };

const props = defineProps<{ userId: string; email: string }>();

const POLL_MS = 2000;

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const localePath = useLocalePath();
const userUrl = `/api/admin/users/${encodeURIComponent(props.userId)}`;
const url = `${userUrl}/deletion`;

const { data, error, refresh } = await useFetch<State>(url);

const deletion = computed(() => data.value?.deletion ?? null);
const active = computed(
  () =>
    deletion.value?.status === "pending" ||
    deletion.value?.status === "running",
);

const number = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

const losses = computed(() => {
  const impact = data.value?.impact;
  if (!impact) return [];
  const connections = (
    ["searchConsole", "analytics", "bing", "analyticsTokens"] as const
  )
    .filter((kind) => impact.connections[kind] > 0)
    .map(
      (kind) =>
        `${t(`admin.user.deletion.${kind}`)}: ${number(impact.connections[kind])}`,
    );
  return [
    { key: "projects", value: number(impact.projects) },
    { key: "keywords", value: number(impact.keywords) },
    { key: "connections", value: connections.join(", ") || number(0) },
    { key: "memberships", value: number(impact.memberships) },
    { key: "apiKeys", value: number(impact.apiKeys) },
  ];
});

/* Google revokes a grant for the whole Google account, so other Rankheld
   accounts connected with it lose access too. Bing and Analytics tokens are
   not revoked. */
const sharesGoogle = computed(() => {
  const connections = data.value?.impact?.connections;
  return !!connections && connections.searchConsole + connections.analytics > 0;
});

const open = ref(false);
const typed = ref("");
const mismatch = ref(false);
const sending = ref(false);

const normalize = (value: string) => value.trim().toLowerCase();
const confirmed = computed(
  () => !!props.email && normalize(typed.value) === normalize(props.email),
);

watch(typed, () => {
  mismatch.value = false;
});

function show() {
  typed.value = "";
  open.value = true;
  refresh();
}

function store(next: Deletion) {
  data.value = { impact: data.value?.impact ?? null, deletion: next };
}

function fail(key: string, failure: unknown) {
  const { statusMessage, message } = failure as {
    statusMessage?: string;
    message?: string;
  };
  $toast.error(t(key), { description: statusMessage ?? message });
}

async function submit() {
  if (sending.value || !confirmed.value) return;
  sending.value = true;
  try {
    const result = await $fetch<{ deletion: Deletion }>(userUrl, {
      method: "DELETE",
      body: { confirmEmail: typed.value.trim() },
    });
    store(result.deletion);
    open.value = false;
  } catch (failure) {
    if ((failure as { statusCode?: number }).statusCode === 422) {
      mismatch.value = true;
    } else {
      fail("admin.user.deletion.failed", failure);
    }
  }
  sending.value = false;
}

async function retry() {
  if (sending.value) return;
  sending.value = true;
  try {
    const result = await $fetch<{ deletion: Deletion }>(`${url}/retry`, {
      method: "POST",
    });
    store(result.deletion);
  } catch (failure) {
    fail("admin.user.deletion.retryFailed", failure);
    await refresh();
  }
  sending.value = false;
}

/* One timer at a time: the next poll is planned when the last one answered. */
let timer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;

function plan() {
  clearTimeout(timer);
  if (!stopped && active.value) timer = setTimeout(poll, POLL_MS);
}

async function poll() {
  try {
    const next = await $fetch<State>(url);
    if (!stopped) data.value = next;
  } catch {
    /* A missed poll is not a failed deletion; the next one asks again. */
  }
  plan();
}

onMounted(() => watch(active, plan, { immediate: true }));
onBeforeUnmount(() => {
  stopped = true;
  clearTimeout(timer);
});
</script>

<template>
  <div class="pt-3 border-t">
    <div
      v-if="error || !data"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 text-sm"
    >
      {{ $t("admin.user.deletion.loadFailed") }}
      <Button variant="outline" @click="refresh()">
        {{ $t("admin.user.deletion.retry") }}
      </Button>
    </div>

    <div v-else-if="deletion" class="space-y-3 text-sm" aria-live="polite">
      <div v-if="active" class="flex flex-wrap items-center gap-2">
        <Spinner class="size-4" />
        <span class="font-medium">{{ $t("admin.user.deletion.running") }}</span>
        <span
          v-if="deletion.projectsTotal !== null"
          class="text-muted-foreground"
        >
          {{
            $t("admin.user.deletion.progress", {
              done: number(deletion.projectsDeleted),
              total: number(deletion.projectsTotal),
            })
          }}
        </span>
      </div>

      <template v-else-if="deletion.status === 'failed'">
        <div role="alert">
          <p class="font-medium text-destructive">
            {{ $t("admin.user.deletion.failed") }}
          </p>
          <p
            v-if="deletion.lastError"
            class="text-muted-foreground break-words"
          >
            {{ deletion.lastError }}
          </p>
        </div>
        <Button
          variant="outline"
          class="w-full sm:w-auto"
          :loading="sending"
          @click="retry"
        >
          {{ $t("admin.user.deletion.retry") }}
        </Button>
      </template>

      <template v-else>
        <p class="flex items-center gap-2 font-medium">
          <Icon name="lucide:circle-check" class="size-4 shrink-0" />
          {{ $t("admin.user.deletion.done") }}
        </p>
        <p
          v-if="deletion.googleRevokeFailed > 0"
          role="alert"
          class="rounded-md bg-amber-bg p-3 text-amber"
        >
          {{ $t("admin.user.deletion.revokeFailed") }}
        </p>
        <Button as-child variant="outline" class="w-full sm:w-auto">
          <NuxtLink :to="localePath('/admin/users')">
            {{ $t("admin.user.deletion.back") }}
          </NuxtLink>
        </Button>
      </template>
    </div>

    <div
      v-else
      class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
    >
      <div>
        <p class="font-medium text-sm text-destructive">
          {{ $t("admin.user.deletion.title") }}
        </p>
        <p class="text-xs text-muted-foreground">
          {{ $t("admin.user.deletion.help") }}
        </p>
      </div>
      <Button variant="destructive" class="shrink-0" @click="show">
        {{ $t("admin.user.deletion.title") }}
      </Button>
    </div>

    <Dialog v-model:open="open">
      <DialogContent
        class="max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{{ $t("admin.user.deletion.title") }}</DialogTitle>
          <DialogDescription>
            {{ $t("admin.user.deletion.irreversible") }}
          </DialogDescription>
        </DialogHeader>
        <form class="min-w-0 space-y-4" novalidate @submit.prevent="submit">
          <dl v-if="losses.length" class="divide-y text-sm">
            <div
              v-for="loss in losses"
              :key="loss.key"
              class="flex justify-between gap-4 py-1.5"
            >
              <dt>
                {{ $t(`admin.user.deletion.${loss.key}`) }}
                <span
                  v-if="loss.key === 'memberships'"
                  class="block text-xs text-muted-foreground"
                >
                  {{ $t("admin.user.deletion.membershipsHint") }}
                </span>
              </dt>
              <dd class="text-right tabular-nums">{{ loss.value }}</dd>
            </div>
          </dl>
          <p
            v-if="sharesGoogle"
            class="rounded-md bg-amber-bg p-3 text-sm text-amber"
          >
            {{ $t("admin.user.deletion.sharedGoogle") }}
          </p>
          <Field :data-invalid="mismatch">
            <FieldLabel for="user-delete-email" class="block break-all">
              {{ $t("admin.user.deletion.confirmLabel", { email }) }}
            </FieldLabel>
            <Input
              id="user-delete-email"
              v-model="typed"
              type="email"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              :aria-invalid="mismatch"
            />
            <p v-if="mismatch" role="alert" class="text-destructive text-sm">
              {{ $t("admin.user.deletion.mismatch") }}
            </p>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">
              {{ $t("admin.user.deletion.cancel") }}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              :loading="sending"
              :disabled="!confirmed || !losses.length"
            >
              {{ $t("admin.user.deletion.title") }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
