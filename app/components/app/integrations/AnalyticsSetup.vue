<script setup lang="ts">
import type {
  AnalyticsProperty,
  AnalyticsSite,
  ProviderInfo,
} from "~/utils/analytics-types";
import {
  analyticsErrorText,
  apiError,
  daysBetween,
  formatDate,
} from "~/utils/analytics-ui";
import type { AnalyticsProviderId } from "~~/shared/utils/analytics-sources";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * Connecting one of the four sources. Google goes to its sign-in and comes
 * back to choose a property; the others take an address and a token, then a
 * website.
 */
const props = defineProps<{
  projectId: string;
  providers: ProviderInfo[];
  initialProvider?: AnalyticsProviderId | null;
  /** The source whose days are still stored, after a disconnect. */
  stored?: AnalyticsProperty | null;
  storedSource?: string | null;
  /** Set when Google sent the user back with a grant. */
  googleConnectionId?: number | null;
  /** Set when Google sent the user back without one. */
  googleProblem?: string | null;
}>();
const emit = defineEmits<{ connected: [] }>();

const { t, locale } = useI18n();

const selected = ref<AnalyticsProviderId>(props.initialProvider ?? "google");
const provider = computed(
  () => props.providers.find((item) => item.id === selected.value) ?? null,
);

const hosting = ref<"cloud" | "own">("cloud");
const address = ref("");
const domain = ref("");
const token = ref("");
const connectionId = ref<number | null>(null);
const sites = ref<AnalyticsSite[]>([]);
const siteId = ref("");
const timeZone = ref("");
const pending = ref(false);
const failure = ref<{ code: string | null; text: string; host: string | null }>(
  {
    code: null,
    text: "",
    host: null,
  },
);
const replace = ref<{ from: string; to: string; zone: string | null } | null>(
  null,
);

const needsDomain = computed(
  () => provider.value?.siteSelection[hosting.value] === "typed",
);
const site = computed(
  () => sites.value.find((item) => item.siteId === siteId.value) ?? null,
);
const timeZones = computed(() => Intl.supportedValuesOf("timeZone"));

function clearFailure() {
  failure.value = { code: null, text: "", host: null };
}

/* Each source has its own fields, so nothing typed for one carries over. */
watch(
  provider,
  (next) => {
    hosting.value = next?.hosting.includes("cloud") ? "cloud" : "own";
    address.value = "";
    domain.value = "";
    token.value = "";
    resetCheck();
  },
  { immediate: true },
);

function resetCheck() {
  connectionId.value = null;
  sites.value = [];
  siteId.value = "";
  timeZone.value = "";
  clearFailure();
}

function fail(error: unknown) {
  const { code, data } = apiError(error);
  failure.value = {
    code,
    host: typeof data.targetHost === "string" ? data.targetHost : null,
    text: analyticsErrorText(t, locale.value, error, {
      source: provider.value?.name,
      provider: selected.value,
      site: site.value?.siteName ?? domain.value,
    }),
  };
}

function pickSites(list: AnalyticsSite[]) {
  sites.value = list;
  siteId.value = list.length === 1 ? list[0]!.siteId : "";
}

watch(siteId, () => {
  timeZone.value =
    site.value?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
});

async function check() {
  clearFailure();
  const own = hosting.value === "own";
  if (own && /^http:\/\//i.test(address.value.trim())) {
    failure.value = {
      code: "needs_https",
      host: null,
      text: t("analyticsUi.setup.needsHttps"),
    };
    return;
  }
  pending.value = true;
  try {
    const created = await $fetch<{ id: number; sites: AnalyticsSite[] }>(
      "/api/analytics/token-connections",
      {
        method: "POST",
        body: {
          provider: selected.value,
          hosting: hosting.value,
          token: token.value.trim(),
          ...(own ? { baseUrl: address.value.trim() } : {}),
          ...(needsDomain.value ? { siteId: domain.value.trim() } : {}),
        },
      },
    );
    connectionId.value = created.id;
    pickSites(created.sites);
  } catch (error) {
    fail(error);
  } finally {
    pending.value = false;
  }
}

function useRedirectTarget() {
  const host = failure.value.host;
  if (!host) return;
  address.value = host.includes("://") ? host : `https://${host}`;
  void check();
}

async function loadGoogleProperties(id: number) {
  pending.value = true;
  clearFailure();
  try {
    const answer = await $fetch<{ sites: AnalyticsSite[] }>(
      `/api/analytics/connections/${id}/properties`,
      { query: { provider: "google" } },
    );
    connectionId.value = id;
    pickSites(answer.sites);
  } catch (error) {
    fail(error);
  } finally {
    pending.value = false;
  }
}

async function connect(replaceStoredData = false) {
  clearFailure();
  pending.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/analytics-connect`,
      {
        method: "POST",
        body: {
          provider: selected.value,
          connectionId: connectionId.value,
          siteId: siteId.value,
          ...(provider.value?.needsTimeZone
            ? { timeZone: timeZone.value }
            : {}),
          ...(replaceStoredData ? { replaceStoredData: true } : {}),
        },
      },
    );
    replace.value = null;
    emit("connected");
  } catch (error) {
    const { code, data, messages } = apiError(error);
    if (code === "analytics_data_exists" && !replaceStoredData) {
      replace.value = {
        from: String(data.from),
        to: String(data.to),
        zone:
          (locale.value.startsWith("en") ? messages?.en : messages?.de) ?? null,
      };
    } else {
      replace.value = null;
      fail(error);
    }
  } finally {
    pending.value = false;
  }
}

const replaceText = computed(() => {
  if (!replace.value) return "";
  const { from, to, zone } = replace.value;
  const named = {
    days: daysBetween(from, to),
    from: formatDate(from, locale.value),
    to: formatDate(to, locale.value),
  };
  if (zone) return `${t("analyticsUi.replace.zone", named)} ${zone}.`;
  return t("analyticsUi.replace.text", {
    ...named,
    source: props.storedSource ?? "",
    target: provider.value?.name ?? "",
  });
});

const oauthHref = computed(() =>
  withOAuthLocale(
    `/api/analytics/oauth-start?projectCuid=${encodeURIComponent(props.projectId)}`,
    locale.value,
  ),
);

onMounted(() => {
  if (props.googleConnectionId) {
    selected.value = "google";
    void loadGoogleProperties(props.googleConnectionId);
  }
});

const fieldClass = "grid gap-1.5 text-sm text-fg";
</script>

<template>
  <div class="space-y-4" data-analytics-setup>
    <div
      class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      role="group"
      :aria-label="t('analyticsUi.title')"
    >
      <button
        v-for="item in providers"
        :key="item.id"
        type="button"
        class="cursor-pointer rounded-xl border p-4 text-left focus-visible:outline-2 focus-visible:outline-ring"
        :class="
          selected === item.id
            ? 'border-blue bg-blue/10'
            : 'border-line bg-card shadow-card hover:bg-hover'
        "
        :aria-pressed="selected === item.id"
        :data-provider="item.id"
        @click="selected = item.id"
      >
        <span class="block text-[15px] font-medium text-fg">
          {{ item.name }}
        </span>
        <span class="mt-1 block text-[13px] text-fg-2">
          {{ t(`analyticsUi.providers.${item.id}`) }}
        </span>
      </button>
    </div>

    <RhCard
      v-if="selected === 'google'"
      :title="t('analyticsUi.setup.connectGoogle')"
    >
      <ul class="mt-4 space-y-2 text-sm text-fg">
        <li class="flex items-start gap-2.5">
          <Icon
            name="lucide:check"
            class="mt-0.5 size-4 shrink-0 text-green"
            aria-hidden="true"
          />
          {{ t("analyticsUi.setup.reads") }}
        </li>
        <li class="flex items-start gap-2.5">
          <Icon
            name="lucide:x"
            class="mt-0.5 size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
          {{ t("analyticsUi.setup.noPersonalData") }}
        </li>
      </ul>

      <p v-if="provider && !provider.configured" class="mt-4 text-sm text-fg-2">
        {{ t("analyticsUi.setup.googleNotConfigured") }}
      </p>
      <template v-else-if="connectionId">
        <div v-if="sites.length > 0" class="mt-5 grid max-w-[420px] gap-3">
          <div :class="fieldClass">
            <span id="analytics-property">
              {{ t("analyticsUi.setup.property") }}
            </span>
            <Select v-model="siteId">
              <SelectTrigger
                class="w-full"
                aria-labelledby="analytics-property"
              >
                <SelectValue
                  :placeholder="t('analyticsUi.setup.chooseProperty')"
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  v-for="item in sites"
                  :key="item.siteId"
                  :value="item.siteId"
                >
                  {{ item.siteName }} ({{ item.siteId }})
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button
            class="justify-self-start"
            :disabled="!siteId"
            :loading="pending"
            @click="connect()"
          >
            {{ t("analyticsUi.setup.connectProperty") }}
          </Button>
        </div>
        <p v-else class="mt-5 text-sm text-fg-2">
          {{ t("analyticsUi.setup.noProperties") }}
        </p>
      </template>
      <template v-else>
        <p v-if="googleProblem" class="mt-4 text-sm text-destructive">
          {{
            googleProblem === "missing-scope"
              ? t("analyticsUi.setup.missingScope")
              : googleProblem === "sign-in-expired"
                ? t("analyticsUi.setup.signInExpired")
                : t("analyticsUi.setup.missingRefreshToken")
          }}
        </p>
        <Button as="a" :href="oauthHref" class="mt-5">
          {{ t("analyticsUi.setup.withGoogle") }}
        </Button>
      </template>
      <p v-if="failure.text" class="mt-4 text-sm text-destructive" role="alert">
        {{ failure.text }}
      </p>
    </RhCard>

    <RhCard
      v-else-if="provider"
      :title="provider.name"
      :subtitle="t(`analyticsUi.measures.${provider.id}`)"
    >
      <form class="mt-5 grid max-w-[460px] gap-4" @submit.prevent="check">
        <div v-if="provider.hosting.length > 1" :class="fieldClass">
          <span>{{ t("analyticsUi.setup.hosting") }}</span>
          <RhSegmented
            v-model="hosting"
            class="justify-self-start"
            :label="t('analyticsUi.setup.hosting')"
            :options="[
              { value: 'cloud', label: t('analyticsUi.setup.cloud') },
              { value: 'own', label: t('analyticsUi.setup.own') },
            ]"
            @update:model-value="resetCheck"
          />
        </div>
        <label v-if="hosting === 'own'" :class="fieldClass">
          {{ t("analyticsUi.setup.address") }}
          <Input
            v-model="address"
            class="font-mono"
            inputmode="url"
            autocomplete="off"
            required
          />
        </label>
        <label v-if="needsDomain" :class="fieldClass">
          {{ t("analyticsUi.setup.domain") }}
          <Input
            v-model="domain"
            class="font-mono"
            autocomplete="off"
            required
          />
          <span class="text-[13px] text-fg-2">
            {{ t("analyticsUi.setup.domainHint") }}
          </span>
        </label>
        <label :class="fieldClass">
          {{
            selected === "matomo"
              ? t("analyticsUi.setup.token")
              : t("analyticsUi.setup.apiKey")
          }}
          <Input v-model="token" type="password" autocomplete="off" required />
          <span v-if="selected === 'matomo'" class="text-[13px] text-fg-2">
            {{ t("analyticsUi.setup.readOnlyEnough") }}
          </span>
          <span
            v-else-if="selected === 'plausible' && hosting === 'cloud'"
            class="text-[13px] text-fg-2"
          >
            {{ t("analyticsUi.setup.cloudPlan") }}
          </span>
          <span
            v-else-if="selected === 'umami' && hosting === 'own'"
            class="text-[13px] text-fg-2"
          >
            {{ t("analyticsUi.setup.ownVersion") }}
          </span>
        </label>

        <div v-if="failure.text" class="space-y-2" role="alert">
          <p class="text-sm text-destructive">{{ failure.text }}</p>
          <div
            v-if="failure.code === 'analytics_base_url_redirects'"
            class="flex gap-2"
          >
            <Button type="button" size="sm" @click="useRedirectTarget">
              {{ t("analyticsUi.setup.useAddress") }}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              @click="clearFailure"
            >
              {{ t("analyticsUi.common.cancel") }}
            </Button>
          </div>
        </div>

        <Button
          v-if="!connectionId"
          type="submit"
          class="justify-self-start"
          :loading="pending"
        >
          {{
            failure.code === "analytics_unreachable" ||
            failure.code === "analytics_version_unsupported" ||
            failure.code === "analytics_plan_required"
              ? t("analyticsUi.setup.checkAgain")
              : t("analyticsUi.setup.check")
          }}
        </Button>
      </form>

      <div
        v-if="connectionId"
        class="mt-5 grid max-w-[460px] gap-4 border-t border-line-soft pt-5"
      >
        <p v-if="sites.length === 0" class="text-sm text-fg-2">
          {{ t("analyticsUi.setup.noSites") }}
        </p>
        <template v-else>
          <div :class="fieldClass">
            <span id="analytics-website">
              {{ t("analyticsUi.setup.website") }}
            </span>
            <Select v-model="siteId">
              <SelectTrigger class="w-full" aria-labelledby="analytics-website">
                <SelectValue
                  :placeholder="t('analyticsUi.setup.chooseWebsite')"
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  v-for="item in sites"
                  :key="item.siteId"
                  :value="item.siteId"
                >
                  {{ item.siteName }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div v-if="provider.needsTimeZone && siteId" :class="fieldClass">
            <span id="analytics-zone">
              {{ t("analyticsUi.setup.timeZone") }}
            </span>
            <Select v-model="timeZone">
              <SelectTrigger class="w-full" aria-labelledby="analytics-zone">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="zone in timeZones" :key="zone" :value="zone">
                  {{ zone }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <RhFacts
            v-if="site"
            :items="[
              ...(!provider.needsTimeZone && site.timeZone
                ? [
                    {
                      key: 'zone',
                      label: t('analyticsUi.setup.timeZone'),
                      value: site.timeZone,
                    },
                  ]
                : []),
              ...(site.currency
                ? [
                    {
                      key: 'currency',
                      label: t('analyticsUi.setup.currency'),
                      value: site.currency,
                    },
                  ]
                : []),
            ]"
          />
          <Button
            class="justify-self-start"
            :disabled="!siteId"
            :loading="pending"
            @click="connect()"
          >
            {{ t("analyticsUi.setup.connectWebsite") }}
          </Button>
        </template>
      </div>
    </RhCard>

    <Dialog
      :open="replace !== null"
      @update:open="(open: boolean) => open || (replace = null)"
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ t("analyticsUi.replace.title") }}</DialogTitle>
          <DialogDescription>{{ replaceText }}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" @click="replace = null">
            {{ t("analyticsUi.common.cancel") }}
          </Button>
          <Button
            variant="destructive"
            :loading="pending"
            @click="connect(true)"
          >
            {{ t("analyticsUi.replace.confirm") }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
