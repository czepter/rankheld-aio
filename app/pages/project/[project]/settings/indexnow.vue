<script setup lang="ts">
import {
  apiError,
  formatCount,
  formatDate,
  formatWhen,
} from "~/utils/analytics-ui";
import type { IndexNowOverview } from "~~/server/services/indexnow/key";

/* Send URLs, the nightly run, the key file and the log. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.title",
});

const route = useRoute();
const projectId = route.params.project as string;

type Skipped = { url: string; reason: string };
type SendAnswer = {
  sent: number;
  skippedCount: number;
  skipped: Skipped[];
  remaining: number;
  submissions: Array<{
    cuid: string;
    host: string;
    urlCount: number;
    responseStatus: number | null;
    fallbackUsed: boolean;
    result: string;
    error: string | null;
  }>;
};

const { t, locale } = useI18n();
const base = `/api/projects/${encodeURIComponent(projectId)}/indexnow`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const { data, error, pending, refresh } = await useAsyncData(
  `indexnow:${projectId}`,
  () => $fetch<IndexNowOverview>(base, { headers }),
);

const hosts = computed(() => data.value?.hosts ?? []);
const bareHost = computed(() => hosts.value[0]?.host ?? "");
const verified = computed(() => hosts.value.some((host) => host.verifiedAt));
const checkedOnce = computed(() =>
  hosts.value.some((host) => host.lastCheckedAt),
);
const logReload = ref(0);

const failureText = (failure: unknown, fallback: string) => {
  const { status, data: detail } = apiError(failure);
  if (status === 429 && detail.retryAfterSeconds) {
    return t("indexnow.ui.wait", { seconds: detail.retryAfterSeconds });
  }
  return fallback;
};

/* ── Key and hosts ─────────────────────────────────────────────────────── */

const keyPending = ref(false);
const keyError = ref("");

async function createKey() {
  keyPending.value = true;
  keyError.value = "";
  try {
    await $fetch(`${base}/key`, { method: "POST" });
    await refresh();
  } catch {
    keyError.value = t("indexnow.ui.createFailed");
  } finally {
    keyPending.value = false;
  }
}

async function verify() {
  keyPending.value = true;
  keyError.value = "";
  try {
    await $fetch(`${base}/verify`, { method: "POST" });
    await refresh();
  } catch (failure) {
    keyError.value = failureText(failure, t("indexnow.ui.checkFailed"));
  } finally {
    keyPending.value = false;
  }
}

type Host = IndexNowOverview["hosts"][number];
const hostView = (host: Host) => {
  if (host.verifiedAt) {
    return {
      tone: "ok" as const,
      chip: t("indexnow.ui.found"),
      text: host.lastCheckedAt
        ? t("indexnow.ui.checkedAt", {
            when: formatWhen(t, host.lastCheckedAt, locale.value),
          })
        : "",
    };
  }
  const reason = host.lastError;
  if (!reason) {
    return {
      tone: "neutral" as const,
      chip: t("indexnow.ui.unchecked"),
      text: "",
    };
  }
  const status = /^http_(\d+)$/.exec(reason)?.[1];
  if (status) {
    return {
      tone: "warn" as const,
      chip: status,
      text:
        status === "404"
          ? t("indexnow.ui.fileNotFound")
          : t("indexnow.hostState.http", { host: host.host, status }),
    };
  }
  if (reason === "key_mismatch") {
    return {
      tone: "warn" as const,
      chip: t("indexnow.ui.otherContent"),
      text: t("indexnow.ui.textMismatch"),
    };
  }
  return {
    tone: "warn" as const,
    chip: t("indexnow.ui.notReachable"),
    text: t(`indexnow.hostState.${reason}`, { host: host.host }),
  };
};

const shortKey = computed(() => {
  const key = data.value?.key ?? "";
  return key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-5)}` : key;
});

const detailsOpen = ref(false);
const copied = ref("");
async function copy(what: string, text: string) {
  await navigator.clipboard.writeText(text);
  copied.value = what;
}
const copyForAgent = () =>
  copy(
    "agent",
    t("indexnow.agentPrompt", {
      host: bareHost.value,
      fileName: data.value!.fileName,
      key: data.value!.key,
    }),
  );
function downloadFile() {
  const url = URL.createObjectURL(
    new Blob([data.value!.fileContent!], { type: "text/plain" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = data.value!.fileName!;
  link.click();
  URL.revokeObjectURL(url);
}

/* ── Sending ───────────────────────────────────────────────────────────── */

const mode = ref("paste");
const text = ref("");
const sending = ref(false);
const sendError = ref("");
const answer = ref<SendAnswer | null>(null);

const lines = computed(() =>
  text.value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean),
);
const max = computed(() => data.value?.limits.maxUrlsPerRequest ?? 10_000);
const tooMany = computed(
  () => mode.value === "paste" && lines.value.length > max.value,
);
const sitemapCount = computed(
  () => (data.value?.pending.new ?? 0) + (data.value?.pending.changed ?? 0),
);
const canSend = computed(
  () =>
    verified.value &&
    !tooMany.value &&
    (mode.value === "paste" ? lines.value.length : sitemapCount.value) > 0,
);

function cut() {
  text.value = lines.value.slice(0, max.value).join("\n");
}

async function send() {
  sending.value = true;
  sendError.value = "";
  answer.value = null;
  try {
    answer.value = await $fetch<SendAnswer>(`${base}/submissions`, {
      method: "POST",
      body:
        mode.value === "paste"
          ? { source: "pasted", urls: lines.value }
          : { source: "sitemap", sitemap: "new_and_changed" },
    });
    if (mode.value === "paste" && answer.value.sent > 0) text.value = "";
  } catch (failure) {
    const { status, data: detail } = apiError(failure);
    sendError.value =
      detail.reason === "no_verified_host"
        ? t("indexnow.notConfirmed")
        : status === 429
          ? failureText(failure, t("indexnow.ui.tooManyRequests"))
          : t("indexnow.ui.sendFailed");
  } finally {
    sending.value = false;
    logReload.value++;
    await refresh();
  }
}

const outcomes = computed(() =>
  (answer.value?.submissions ?? []).map((item) => {
    if (item.result === "accepted") {
      return {
        key: item.cuid,
        ok: true,
        text: t(
          item.fallbackUsed ? "indexnow.ui.fallback" : "indexnow.ui.sent",
          {
            count: formatCount(item.urlCount, locale.value),
            host: item.host,
            status: item.responseStatus,
          },
        ),
      };
    }
    const reason =
      item.error === "key_invalid"
        ? t("indexnow.ui.keyInvalid")
        : item.error === "too_many_requests"
          ? t("indexnow.ui.tooManyRequests")
          : item.error
            ? t(`indexnow.error.${item.error}`)
            : t("indexnow.ui.sendFailed");
    return { key: item.cuid, ok: false, text: reason };
  }),
);
const unverifiedHosts = computed(() => [
  ...new Set(
    (answer.value?.skipped ?? [])
      .filter((item) => item.reason === "host_not_verified")
      .map((item) => new URL(item.url).host),
  ),
]);

/* ── The nightly run ───────────────────────────────────────────────────── */

const settingsError = ref("");
const cap = ref(500);
watch(
  () => data.value?.settings.autoDailyCap,
  (value) => {
    if (value !== undefined) cap.value = value;
  },
  { immediate: true },
);

async function save(body: { autoSubmit?: boolean; autoDailyCap?: number }) {
  settingsError.value = "";
  try {
    await $fetch(`${base}/settings`, { method: "PATCH", body });
    await refresh();
  } catch {
    settingsError.value = t("indexnow.ui.saveFailed");
  }
}

function saveCap() {
  const value = Number(cap.value);
  if (!Number.isInteger(value) || value < 1 || value > 10_000) {
    settingsError.value = t("indexnow.ui.capRange", { min: 1, max: "10.000" });
    return;
  }
  if (value !== data.value?.settings.autoDailyCap) {
    void save({ autoDailyCap: value });
  }
}
</script>

<template>
  <p v-if="!data && pending" class="text-sm text-fg-2">
    {{ t("analyticsUi.common.loading") }}
  </p>
  <RhCard v-else-if="!data || error">
    <p class="text-sm text-destructive" role="alert">
      {{ t("analyticsUi.common.statusFailed") }}
    </p>
    <Button variant="outline" size="sm" class="mt-3" @click="refresh()">
      {{ t("analyticsUi.common.retry") }}
    </Button>
  </RhCard>

  <div v-else class="space-y-6" data-indexnow>
    <div>
      <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
        {{ t("indexnow.title") }}
      </h2>
      <p v-if="data.lastSubmissionAt" class="mt-1.5 text-sm text-fg-2">
        {{
          t("indexnow.ui.lastSubmission", {
            when: formatWhen(t, data.lastSubmissionAt, locale),
          })
        }}
        ·
        {{
          t("indexnow.ui.thisWeek", {
            count: formatCount(data.urlsLast7Days, locale),
          })
        }}
      </p>
    </div>

    <RhCard v-if="!data.configured">
      <ol class="list-decimal space-y-1 pl-5 text-sm text-fg-2">
        <li>{{ t("indexnow.ui.stepKey") }}</li>
        <li>{{ t("indexnow.ui.stepPublish") }}</li>
        <li>{{ t("indexnow.ui.stepCheck") }}</li>
      </ol>
      <p v-if="keyError" class="mt-3 text-sm text-destructive" role="alert">
        {{ keyError }}
      </p>
      <AppCapabilityGate
        capability="project.write"
        :label="t('indexnow.ui.createKey')"
        class="mt-4"
      >
        <Button class="mt-4" :loading="keyPending" @click="createKey">
          {{ t("indexnow.ui.createKey") }}
        </Button>
      </AppCapabilityGate>
    </RhCard>

    <template v-else>
      <RhCard v-if="!verified" data-publish>
        <ol class="space-y-5">
          <li class="flex items-center gap-2 text-sm text-fg-2">
            <Icon
              name="lucide:check"
              class="size-4 text-green"
              aria-hidden="true"
            />
            {{ t("indexnow.ui.stepKeyDone") }}
          </li>
          <li>
            <h3 class="text-[15px] font-medium text-fg">
              {{ t("indexnow.ui.stepPublish") }}
            </h3>
            <p class="mt-1 text-sm text-fg-2">
              {{ t("indexnow.ui.publishText") }}
            </p>
            <dl class="mt-3 space-y-3">
              <div
                v-for="item in [
                  {
                    key: 'name',
                    label: t('indexnow.ui.fileName'),
                    value: data.fileName!,
                  },
                  {
                    key: 'content',
                    label: t('indexnow.ui.fileContent'),
                    value: data.fileContent!,
                  },
                ]"
                :key="item.key"
              >
                <dt class="text-[13px] text-fg-2">{{ item.label }}</dt>
                <dd class="mt-1 flex flex-wrap items-center gap-2">
                  <code class="min-w-0 font-mono text-[13px] break-all">
                    {{ item.value }}
                  </code>
                  <Button
                    variant="outline"
                    size="sm"
                    @click="copy(item.key, item.value)"
                  >
                    {{
                      copied === item.key
                        ? t("indexnow.ui.copied")
                        : t("indexnow.ui.copy")
                    }}
                  </Button>
                </dd>
              </div>
            </dl>
            <div class="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" @click="downloadFile">
                {{ t("indexnow.ui.loadFile") }}
              </Button>
              <Button variant="outline" size="sm" @click="copyForAgent">
                {{
                  copied === "agent"
                    ? t("indexnow.ui.copied")
                    : t("indexnow.ui.copyForAgent")
                }}
              </Button>
            </div>
          </li>
          <li>
            <h3 class="text-[15px] font-medium text-fg">
              {{ t("indexnow.ui.stepCheck") }}
            </h3>
            <p v-if="checkedOnce" class="mt-1 text-sm text-amber">
              {{ t("indexnow.ui.bothMissing") }}
            </p>
            <p class="mt-1 text-sm text-fg-2">
              {{ t("indexnow.ui.redirectNote") }}
            </p>
            <AppCapabilityGate
              capability="project.write"
              :label="t('indexnow.ui.stepCheck')"
              class="mt-3"
            >
              <Button
                size="sm"
                class="mt-3"
                :loading="keyPending"
                @click="verify"
              >
                {{
                  checkedOnce
                    ? t("indexnow.ui.checkAgain")
                    : t("indexnow.ui.stepCheck")
                }}
              </Button>
            </AppCapabilityGate>
          </li>
        </ol>
      </RhCard>

      <RhCard :title="t('indexnow.ui.sendUrls')">
        <template #actions>
          <AppCapabilityGate capability="project.write">
            <RhSegmented
              v-model="mode"
              :label="t('indexnow.ui.sendMode')"
              :options="[
                { value: 'paste', label: t('indexnow.ui.paste') },
                {
                  value: 'sitemap',
                  label: t('indexnow.ui.sitemap', { count: sitemapCount }),
                },
              ]"
            />
          </AppCapabilityGate>
        </template>

        <!-- Without the right to send, only what the sitemaps hold is left. -->
        <AppCapabilityGate capability="project.write">
          <div v-if="mode === 'paste'" class="mt-4">
            <label class="grid gap-1.5 text-sm text-fg">
              {{ t("indexnow.ui.pasteLabel") }}
              <textarea
                v-model="text"
                rows="5"
                class="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-[13px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                spellcheck="false"
              />
            </label>
          </div>
          <div v-else class="mt-4 space-y-1 text-sm">
            <p class="text-fg">
              {{
                t("indexnow.ui.sitemapPending", {
                  new: formatCount(data.pending.new, locale),
                  changed: formatCount(data.pending.changed, locale),
                })
              }}
            </p>
            <p v-if="!data.pending.sitemapHasLastmod" class="text-fg-2">
              {{ t("indexnow.noLastmod") }}
            </p>
          </div>
          <template #locked>
            <div class="mt-4 space-y-1 text-sm">
              <p class="text-fg">
                {{
                  t("indexnow.ui.sitemapPending", {
                    new: formatCount(data.pending.new, locale),
                    changed: formatCount(data.pending.changed, locale),
                  })
                }}
              </p>
              <p v-if="!data.pending.sitemapHasLastmod" class="text-fg-2">
                {{ t("indexnow.noLastmod") }}
              </p>
            </div>
          </template>
        </AppCapabilityGate>

        <div class="mt-2 flex flex-wrap justify-between gap-2 text-[13px]">
          <p class="text-fg-2">
            {{ t("indexnow.ui.hostsOnly", { host: bareHost }) }}
          </p>
          <AppCapabilityGate capability="project.write">
            <p
              v-if="mode === 'paste'"
              class="tabular-nums"
              :class="tooMany ? 'text-destructive' : 'text-fg-2'"
            >
              {{
                t("indexnow.ui.counter", {
                  count: formatCount(lines.length, locale),
                  max: formatCount(max, locale),
                })
              }}
            </p>
          </AppCapabilityGate>
        </div>
        <div v-if="tooMany" class="mt-2 flex flex-wrap items-center gap-3">
          <p class="text-sm text-destructive" role="alert">
            {{ t("indexnow.ui.tooMany", { max: formatCount(max, locale) }) }}
          </p>
          <Button variant="outline" size="sm" @click="cut">
            {{ t("indexnow.ui.cut", { from: formatCount(max + 1, locale) }) }}
          </Button>
        </div>

        <div class="mt-4 flex flex-wrap items-center gap-3">
          <AppCapabilityGate capability="project.write">
            <Button :disabled="!canSend" :loading="sending" @click="send">
              {{ t("indexnow.ui.send") }}
            </Button>
          </AppCapabilityGate>
          <p v-if="!verified" class="text-sm text-fg-2">
            {{ t("indexnow.notConfirmed") }}
          </p>
        </div>

        <div class="mt-3 space-y-1 text-sm" aria-live="polite">
          <p v-if="sendError" class="text-destructive">{{ sendError }}</p>
          <p
            v-for="outcome in outcomes"
            :key="outcome.key"
            :class="outcome.ok ? 'text-green' : 'text-destructive'"
          >
            {{ outcome.text }}
          </p>
          <template v-if="answer">
            <p v-if="answer.sent === 0 && outcomes.length === 0">
              {{ t("indexnow.ui.nothingSent") }}
            </p>
            <template v-if="answer.skippedCount > 0">
              <p class="text-fg">
                {{
                  t("indexnow.ui.skipped", {
                    count: formatCount(answer.skippedCount, locale),
                  })
                }}
              </p>
              <ul class="space-y-1">
                <li
                  v-for="item in answer.skipped.slice(0, 20)"
                  :key="item.url"
                  class="flex flex-wrap items-center justify-between gap-2"
                >
                  <span class="font-mono text-[13px] [overflow-wrap:anywhere]">
                    {{ item.url }}
                  </span>
                  <RhChip>
                    {{ t(`indexnow.ui.skippedReason.${item.reason}`) }}
                  </RhChip>
                </li>
              </ul>
            </template>
            <p v-for="host in unverifiedHosts" :key="host" class="text-fg-2">
              {{ t("indexnow.ui.missingFile", { host }) }}
              <button
                type="button"
                class="rh-link cursor-pointer"
                @click="verify"
              >
                {{ t("indexnow.ui.verifyLink") }}
              </button>
            </p>
            <p v-if="answer.remaining > 0" class="text-fg-2">
              {{
                t("indexnow.ui.remaining", {
                  count: formatCount(answer.remaining, locale),
                })
              }}
            </p>
          </template>
        </div>
        <!-- RANKH-64: the card says which engines take part. -->
        <p class="mt-3 text-[13px] text-fg-2">
          {{ t("indexnow.googleNote") }}
        </p>
      </RhCard>

      <RhCard>
        <AppReadOnlyFields capability="project.write">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span id="indexnow-auto" class="text-[15px] font-medium text-fg">
              {{ t("indexnow.ui.autoSend") }}
            </span>
            <div class="flex flex-wrap items-center gap-3 text-sm text-fg-2">
              <label class="flex items-center gap-2">
                {{ t("indexnow.ui.atMost") }}
                <Input
                  v-model="cap"
                  type="number"
                  min="1"
                  max="10000"
                  class="w-24"
                  @change="saveCap"
                />
                {{ t("indexnow.ui.perDay") }}
              </label>
              <Switch
                :model-value="data.settings.autoSubmit"
                aria-labelledby="indexnow-auto"
                @update:model-value="
                  (value: boolean) => save({ autoSubmit: value })
                "
              />
            </div>
          </div>
          <p
            v-if="settingsError"
            class="mt-2 text-sm text-destructive"
            role="alert"
          >
            {{ settingsError }}
          </p>
        </AppReadOnlyFields>
      </RhCard>

      <section>
        <div class="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 class="text-[17px] font-medium text-fg">
            {{ t("indexnow.ui.keyAndFile") }}
          </h3>
          <AppCapabilityGate capability="project.write">
            <button
              type="button"
              class="rh-link cursor-pointer text-[14.5px]"
              :disabled="keyPending"
              @click="verify"
            >
              {{
                keyPending
                  ? t("indexnow.ui.checking")
                  : t("indexnow.ui.checkAgain")
              }}
            </button>
          </AppCapabilityGate>
        </div>
        <RhCard>
          <p v-if="keyError" class="text-sm text-destructive" role="alert">
            {{ keyError }}
          </p>
          <RhFacts
            :items="[
              { key: 'key', label: t('indexnow.ui.key'), value: shortKey },
              {
                key: 'created',
                label: t('indexnow.ui.created'),
                value: data.keyCreatedAt
                  ? formatDate(data.keyCreatedAt, locale)
                  : '—',
              },
            ]"
          />
          <ul class="divide-y divide-line-soft border-t border-line-soft">
            <li
              v-for="host in hosts"
              :key="host.host"
              class="flex flex-wrap items-center gap-3 py-2.5 text-sm"
            >
              <span class="min-w-0 flex-1 font-mono text-[13px] break-all">
                {{ host.host }}
              </span>
              <RhChip :tone="hostView(host).tone">
                {{ hostView(host).chip }}
              </RhChip>
              <span class="text-fg-2">{{ hostView(host).text }}</span>
            </li>
          </ul>
          <div class="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              class="rh-link cursor-pointer text-sm"
              :aria-expanded="detailsOpen"
              @click="detailsOpen = !detailsOpen"
            >
              {{ t("indexnow.ui.fileDetails") }}
            </button>
            <Button variant="outline" size="sm" @click="copyForAgent">
              {{
                copied === "agent"
                  ? t("indexnow.ui.copied")
                  : t("indexnow.ui.copyForAgent")
              }}
            </Button>
          </div>
          <dl v-if="detailsOpen" class="mt-3 space-y-2 text-sm">
            <dt class="text-fg-2">{{ t("indexnow.ui.fileName") }}</dt>
            <dd class="font-mono text-[13px] break-all">{{ data.fileName }}</dd>
            <dt class="text-fg-2">{{ t("indexnow.ui.fileContent") }}</dt>
            <dd class="font-mono text-[13px] break-all">
              {{ data.fileContent }}
            </dd>
          </dl>
        </RhCard>
      </section>

      <AppIntegrationsIndexNowLog :project-id="projectId" :reload="logReload" />
    </template>
  </div>
</template>
