<script setup lang="ts">
/*
 * Backlinks (RANKH-54, RANKH-55): overview, links, referring domains and top
 * pages of one target. Opening the page asks the provider for nothing: every
 * paid step is a button with its price.
 */
import { computed, nextTick, ref, shallowRef, watch } from "vue";

import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { useBacklinkExport } from "~/composables/useBacklinkExport";
import { useBacklinkOverview } from "~/composables/useBacklinkOverview";
import { useBacklinkTable } from "~/composables/useBacklinkTable";
import { useProjectData } from "~/composables/useProjectData";
import { useProjectSpend } from "~/composables/useProjectSpend";
import type { PanelDomain } from "~/components/research/BacklinkDomainPanel.vue";
import type { RecentSearch } from "~/components/research/BacklinkRecentSearches.vue";
import {
  ageOf,
  dayLabel,
  defaultView,
  failureOf,
  failureText,
  gateOf,
} from "~/utils/backlinks-view";
import type {
  BacklinkGate,
  BacklinkTabKey,
  BacklinkTarget,
  BacklinkView,
} from "~/utils/backlinks-view";
import { formatUsd } from "~~/shared/utils/money";
import type { BacklinkArchiveStatus } from "~~/shared/types/backlinks";
import type {
  BacklinkDomainRow,
  BacklinkLinkRow,
  BacklinkPageRow,
  BacklinkSearchView,
} from "~~/shared/types/backlink-tables";
import { scopeHasHistory } from "~~/shared/utils/backlink-figures";
import { BACKLINK_PAGES_SCOPES } from "~~/shared/utils/backlink-table-limits";
import type { ResearchScope } from "~~/shared/utils/research-target";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.research.backlinks",
});

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { isAdmin } = useAuth();

const projectId = String(route.params.project);
const project = `/api/projects/${encodeURIComponent(projectId)}`;
const { project: currentProject } = await useProjectData(projectId, undefined, {
  feeds: [],
});

useHead({ title: () => t("research.backlinks.title") });

// ---------------------------------------------------------------------------
// What is in the address: the tab and the spam switch survive a reload.

const TABS: BacklinkTabKey[] = [
  "overview",
  "links",
  "referring_domains",
  "pages",
];

const setQuery = (patch: Record<string, string | undefined>) =>
  router.replace({ query: { ...route.query, ...patch } });

const tab = computed<BacklinkTabKey>({
  get: () => TABS.find((key) => key === route.query.tab) ?? "overview",
  set: (key) => void setQuery({ tab: key === "overview" ? undefined : key }),
});
const includeSpam = computed({
  get: () => route.query.spam === "all",
  set: (all: boolean) => void setQuery({ spam: all ? "all" : undefined }),
});

// ---------------------------------------------------------------------------
// The target: what the field says, and what the page looks at.

const text = ref(currentProject.value?.domain ?? "");
const scope = ref<ResearchScope>("subdomains");
const committed = shallowRef<BacklinkTarget | null>(
  text.value ? { target: text.value, scope: scope.value } : null,
);

// ---------------------------------------------------------------------------
// Data and gates

const gate = ref<BacklinkGate | null>(null);
const onFailure = (code: string) => {
  gate.value = gateOf(code) ?? gate.value;
};
const { data: spend } = useProjectSpend(projectId);
/* The owner's cap can stop paid loads while the project itself is not. */
const limitReached = computed(
  () => spend.value?.state === "reached" || !!spend.value?.accountFreeUsedUp,
);
const blocked = computed(() => !!gate.value || limitReached.value);

const overview = useBacklinkOverview({ projectId, onFailure });
const table = <
  Row extends BacklinkLinkRow | BacklinkDomainRow | BacklinkPageRow,
>(
  name: "links" | "referring_domains" | "pages",
) =>
  useBacklinkTable<Row>({
    projectId,
    table: name,
    target: () => committed.value,
    includeSpam: () => includeSpam.value,
    onFailure,
  });
const links = table<BacklinkLinkRow>("links");
const domains = table<BacklinkDomainRow>("referring_domains");
const pages = table<BacklinkPageRow>("pages");
const panelLinks = table<BacklinkLinkRow>("links");
const tables = { links, referring_domains: domains, pages };
const exporter = useBacklinkExport(projectId);

const activeTable = computed(() =>
  tab.value === "overview" ? null : tables[tab.value],
);

const archive = shallowRef<BacklinkArchiveStatus | null>(null);
async function readArchive() {
  try {
    archive.value = await $fetch<BacklinkArchiveStatus>(
      `${project}/backlinks/archive`,
    );
  } catch (error) {
    onFailure((await failureOf(error)).code);
  }
}

const searches = shallowRef<RecentSearch[]>([]);
async function readSearches() {
  try {
    const answer = await $fetch<{ searches: RecentSearch[] }>(
      `${project}/research/searches`,
      { query: { kind: "backlinks" } },
    );
    searches.value = answer.searches;
  } catch {
    /* The list is a shortcut; the page works without it. */
  }
}

if (import.meta.client) {
  void readArchive();
  void readSearches();
}

/* A bought answer changes the list of searches and today's recorded figure. */
watch(
  () => [overview.result?.summary, links.result, domains.result, pages.result],
  () => {
    void readSearches();
    if (overview.result?.summary?.snapshot) void readArchive();
  },
);

// ---------------------------------------------------------------------------
// Search, reopen, jumps

const fullRange = ref(false);
const panel = ref<PanelDomain | null>(null);

/** Looks at another target: nothing of the old one stays on screen. */
function commit(next: BacklinkTarget) {
  text.value = next.target;
  scope.value = next.scope;
  committed.value = next;
  overview.reset();
  links.reset();
  domains.reset();
  pages.reset();
  exporter.reset();
  panel.value = null;
  fullRange.value = false;
}

const pagesUnavailable = computed(
  () =>
    !(BACKLINK_PAGES_SCOPES as readonly string[]).includes(
      committed.value?.scope ?? "subdomains",
    ),
);

async function search() {
  const next = { target: text.value.trim(), scope: scope.value };
  if (!next.target) return;
  commit(next);
  await nextTick();
  if (tab.value === "overview") {
    await overview.load({ ...next, includeSpam: includeSpam.value });
  } else if (!(tab.value === "pages" && pagesUnavailable.value)) {
    await activeTable.value!.load();
  }
}

function viewOf(
  name: "links" | "referring_domains" | "pages",
  view: BacklinkSearchView,
): BacklinkView {
  const base = defaultView(name, view.includeSpam);
  return {
    ...base,
    mode: view.mode ?? base.mode,
    sourceDomain: view.sourceDomain,
    sourceRootDomain: view.sourceRootDomain,
    sort: view.sort ?? base.sort,
    filters: view.filters ?? {},
    pageSize: view.pageSize ?? base.pageSize,
  };
}

async function openSearch(entry: RecentSearch) {
  const { target, view, includeSpam: all } = entry.params;
  const next = { target: `${target.host}${target.path}`, scope: target.scope };
  const name = view && view.tab !== "overview" ? view.tab : null;
  const spam = view?.includeSpam ?? all;
  commit(next);
  await setQuery({
    tab: name ?? undefined,
    spam: spam ? "all" : undefined,
  });
  if (name) await tables[name].reopen(viewOf(name, view!));
  else await overview.reopen({ ...next, includeSpam: spam });
}

/** "Links" of a top page: the links to exactly that address. */
async function linksOfPage(url: string) {
  commit({ target: url, scope: "url" });
  await setQuery({ tab: "links" });
  await links.load();
}

// ---------------------------------------------------------------------------
// The panel of one linking domain

async function openDomain(row: BacklinkLinkRow | BacklinkDomainRow) {
  panelLinks.reset();
  if ("domainKey" in row) {
    if (!row.domainKey) return;
    panel.value = {
      name: row.domain ?? row.domainKey,
      key: row.domainKey,
      root: true,
      rank: row.rank,
      spamScore: row.spamScore,
      links: row.backlinks,
      pages: row.referringPages,
    };
  } else {
    if (!row.sourceDomainKey) return;
    panel.value = {
      name: row.sourceDomain ?? row.sourceDomainKey,
      key: row.sourceDomainKey,
      root: false,
      rank: row.sourceDomainRank,
      spamScore: null,
      links: row.domainLinks,
      pages: null,
    };
  }
  await panelLinks.load(domainView(panel.value));
}

function domainView(domain: PanelDomain): BacklinkView {
  return {
    ...defaultView("links", includeSpam.value),
    mode: "all",
    ...(domain.root
      ? { sourceRootDomain: domain.key }
      : { sourceDomain: domain.key }),
  };
}

function closePanel() {
  panelLinks.paid.cancel();
  panel.value = null;
}

/* The same request as the panel's, so what is loaded there costs nothing. */
async function filterByDomain() {
  const view = domainView(panel.value!);
  closePanel();
  await setQuery({ tab: "links" });
  await links.load({
    ...view,
    sourceDomain: view.sourceDomain,
    sourceRootDomain: view.sourceRootDomain,
  });
}

// ---------------------------------------------------------------------------
// The spam switch: every state is its own request, priced first.

/* An export belongs to the table it was started on. */
watch(tab, () => exporter.reset());

watch([includeSpam, tab], ([all]) => {
  if (tab.value === "overview") {
    const shown = overview.result?.request;
    if (!shown) return;
    if (shown.includeSpam === all) overview.paid.cancel();
    else void overview.load({ ...shown, includeSpam: all });
    return;
  }
  const active = activeTable.value!;
  if (!active.shown) return;
  if (active.shown.includeSpam !== all) {
    void active.load({ includeSpam: all, page: 1 });
  } else if (active.change === "spam") {
    active.paid.cancel();
  }
});

const overviewSpamChange = computed(
  () =>
    !!overview.result &&
    !!overview.request &&
    overview.request.includeSpam !== overview.result.request.includeSpam,
);
const overviewTitle = computed(() => {
  if (!overviewSpamChange.value) {
    return {
      title: t("research.backlinks.confirm.search"),
      subtitle: t(
        scopeHasHistory(overview.request?.scope ?? "subdomains")
          ? "research.backlinks.confirm.searchParts"
          : "research.backlinks.confirm.searchFigures",
      ),
      verb: t("research.backlinks.confirm.searchVerb"),
    };
  }
  return {
    title: t(
      `research.backlinks.confirm.${overview.request!.includeSpam ? "withSpam" : "withoutSpam"}`,
    ),
    subtitle: undefined,
    verb: t("research.backlinks.confirm.load"),
  };
});

const tableSpamTitle = computed(() =>
  t(
    `research.backlinks.confirm.${activeTable.value?.request?.view.includeSpam ? "withSpam" : "withoutSpam"}`,
  ),
);

// ---------------------------------------------------------------------------
// Head meta and overview texts

const summary = computed(() => overview.result?.summary ?? null);
const history = computed(() => overview.result?.history ?? null);

const stale = computed(() => !!summary.value?.stale || !!history.value?.stale);
const meta = computed(() => {
  const answer = summary.value;
  if (tab.value !== "overview" || !answer) return null;
  const age = ageOf(answer.fetchedAt, new Date(), locale.value);
  if (answer.stale || age.key === "date") {
    return t("research.backlinks.head.loadedOn", {
      date: dayLabel(answer.fetchedAt, locale.value),
    });
  }
  const when =
    age.key === "now"
      ? t("research.backlinks.head.loadedNow")
      : t(
          `research.backlinks.head.loaded${age.key === "minutes" ? "Minutes" : "Hours"}`,
          { count: age.count },
        );
  const costs = [answer.costUsd, history.value?.costUsd ?? 0];
  const total = costs.includes(null)
    ? null
    : costs.reduce((sum, value) => sum! + value!, 0);
  const price = total ? formatUsd(total, locale.value) : null;
  return price ? `${when} · ${price}` : when;
});

const historyEmpty = computed(() => {
  const shown = overview.result;
  if (!shown) return null;
  if (shown.history) {
    return shown.history.hasData
      ? null
      : t("research.backlinks.state.noHistory");
  }
  const code = shown.missing.find((part) => part.part === "history")?.code;
  if (code === "scope_not_supported") {
    return t("research.backlinks.state.historyScope");
  }
  if (code === "expired") return t("research.backlinks.state.historyExpired");
  const known = code ? failureText({ code }) : undefined;
  return known
    ? t(known.key, known.params ?? {})
    : t("research.backlinks.state.historyFailed");
});

/* The recording is of the project's own domain with all its subdomains. */
const ownRecording = computed(
  () =>
    !!summary.value?.isOwnDomain &&
    overview.result?.request.scope === "subdomains",
);
/* The card belongs to the own domain: not shown next to a foreign one. */
const showArchive = computed(
  () => !!archive.value && (!summary.value || summary.value.isOwnDomain),
);

async function setRange(full: boolean) {
  if (await overview.range(full)) fullRange.value = full;
}

const gateLink = computed(() =>
  gate.value
    ? localePath("/admin/settings")
    : localePath(`/project/${projectId}/settings/costs`),
);
const notice = computed(() => {
  if (gate.value) {
    const admin = isAdmin.value;
    return {
      title: t(`research.backlinks.gate.${gate.value}.title`),
      text: t(
        admin
          ? `research.backlinks.gate.${gate.value}.admin`
          : "research.backlinks.gate.ask",
      ),
      link: admin ? t(`research.backlinks.gate.${gate.value}.link`) : null,
      help: false,
    };
  }
  if (!limitReached.value) return null;
  const now = spend.value!;
  const reached = now.state === "reached";
  if (!reached || now.scope === "account_month") {
    return {
      ...accountLimitText(
        {
          reached,
          resumesOn: reached
            ? now.limitEndsOn
            : now.accountFreeUsedUp!.resumesOn,
          tooSmall: reached && now.accountTooSmall,
        },
        t,
        locale.value,
      ),
      link: t("research.backlinks.gate.limit.link"),
    };
  }
  const spent = formatUsd(spend.value?.monthSpentUsd, locale.value);
  const limit = formatUsd(spend.value?.monthLimitUsd, locale.value);
  return {
    title: t("research.backlinks.gate.limit.title"),
    text:
      spent && limit
        ? t("research.backlinks.gate.limit.spent", { spent, limit })
        : t("research.backlinks.gate.limit.blocked"),
    link: t("research.backlinks.gate.limit.link"),
    help: false,
  };
});

const tabLabels = computed(() =>
  TABS.map((key) => ({
    key,
    label: t(`research.backlinks.tabs.${key}`),
  })),
);
</script>

<template>
  <div class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.backlinks.title')" />

    <RhCard v-if="notice" class="mt-8" role="status">
      <div class="flex items-start gap-3">
        <Icon
          name="lucide:triangle-alert"
          class="mt-0.5 size-4 shrink-0 text-amber"
          aria-hidden="true"
        />
        <div>
          <h2 class="text-[15px] font-medium text-fg">{{ notice.title }}</h2>
          <p v-if="notice.text" class="mt-1 text-sm text-fg-2">
            {{ notice.text }}
          </p>
          <div v-if="notice.help" class="mt-2">
            <AppAiVisibilityLimitHelp />
          </div>
          <NuxtLink
            v-if="notice.link"
            :to="gateLink"
            class="rh-link mt-2 inline-block text-sm"
          >
            {{ notice.link }}
          </NuxtLink>
        </div>
      </div>
    </RhCard>

    <ResearchBacklinkHeadCard
      v-model:target="text"
      v-model:scope="scope"
      v-model:include-spam="includeSpam"
      :class="notice ? 'mt-4' : 'mt-8'"
      :disabled="blocked || overview.paid.phase === 'running'"
      :meta="meta"
      :stale="stale"
      @search="search"
      @refresh="overview.load(overview.result!.request)"
    >
      <template #bar>
        <AppPaidActionConfirm
          v-if="tab === 'overview' && !overviewSpamChange && !overview.expired"
          :action="overview.paid"
          :title="overviewTitle.title"
          :subtitle="overviewTitle.subtitle"
          :verb="overviewTitle.verb"
          :up-to="false"
        />
      </template>
      <template #spam-bar>
        <AppPaidActionConfirm
          v-if="tab === 'overview' && overviewSpamChange"
          :action="overview.paid"
          :title="overviewTitle.title"
          :verb="overviewTitle.verb"
          :up-to="false"
        />
        <AppPaidActionConfirm
          v-else-if="activeTable?.result && activeTable.change === 'spam'"
          :action="activeTable.paid"
          :title="tableSpamTitle"
          :verb="t('research.backlinks.confirm.load')"
          :up-to="false"
        />
      </template>
    </ResearchBacklinkHeadCard>

    <Tabs v-model="tab" class="mt-6">
      <TabsList
        class="w-full justify-start gap-7 rounded-none border-b border-line bg-transparent p-0"
      >
        <TabsTrigger
          v-for="entry in tabLabels"
          :key="entry.key"
          :value="entry.key"
          class="h-10 rounded-none border-b-2 border-transparent px-0 text-[15px] data-[state=active]:border-fg data-[state=active]:bg-transparent data-[state=active]:shadow-none"
        >
          {{ entry.label }}
        </TabsTrigger>
      </TabsList>
    </Tabs>

    <div class="mt-6">
      <div
        v-if="tab === 'overview'"
        class="grid gap-x-[42px] gap-y-6 lg:grid-cols-[minmax(0,1fr)_340px]"
      >
        <ResearchBacklinkFigures
          v-if="summary"
          :summary="summary"
          class="lg:col-span-2"
        />
        <ResearchBacklinkLoadCard
          v-else-if="overview.expired"
          class="lg:col-span-2"
          :title="t('research.backlinks.tabs.overview')"
          :button="t('research.backlinks.state.refetch')"
          :action="overview.paid"
          :confirm-title="t('research.backlinks.confirm.search')"
          :disabled="blocked"
          @load="overview.load(overview.request!)"
        />
        <RhCard
          v-else-if="overview.paid.phase === 'running' || overview.reopening"
          class="lg:col-span-2"
          aria-busy="true"
        >
          <p class="text-sm text-fg-2">
            {{ t("research.backlinks.state.loading") }}
          </p>
          <div class="mt-4 flex flex-col gap-3" aria-hidden="true">
            <span class="h-3 w-[70%] animate-pulse rounded-full bg-raised" />
            <span class="h-3 w-[45%] animate-pulse rounded-full bg-raised" />
            <span class="h-3 w-[58%] animate-pulse rounded-full bg-raised" />
          </div>
        </RhCard>

        <div class="flex min-w-0 flex-col gap-5">
          <template v-if="overview.result">
            <ResearchBacklinkGrowthCard
              :points="history?.points ?? []"
              :snapshots="ownRecording ? (archive?.snapshots ?? []) : []"
              :since="ownRecording ? (archive?.scheduledSince ?? null) : null"
              :empty-text="historyEmpty"
              :full-range="fullRange"
              @range="setRange"
            />
            <ResearchBacklinkNewLostCard
              :points="history?.points ?? []"
              :empty-text="historyEmpty"
            />
            <p
              v-if="!includeSpam && !historyEmpty"
              class="text-[13px] text-fg-3"
            >
              {{ t("research.backlinks.growth.allLinks") }}
            </p>
          </template>
        </div>

        <aside class="flex min-w-0 flex-col gap-6">
          <ResearchBacklinkArchiveCard
            v-if="showArchive"
            :project-id="projectId"
            :status="archive!"
            @changed="readArchive"
          />
          <!-- Reopening a backlink search needs the right to spend. -->
          <AppCapabilityGate capability="project.spend">
            <ResearchBacklinkRecentSearches
              :searches="searches"
              @open="openSearch"
            />
          </AppCapabilityGate>
        </aside>
      </div>

      <RhCard v-else-if="tab === 'pages' && pagesUnavailable">
        <p class="text-sm text-fg-2">
          {{ t("research.backlinks.state.pagesScope") }}
        </p>
      </RhCard>

      <ResearchBacklinkTableView
        v-else
        :key="tab"
        :table="activeTable!"
        :exporter="exporter"
        :blocked="blocked"
        :include-spam="includeSpam"
        :selected="panel?.key"
        @domain="openDomain"
        @links="linksOfPage"
        @show-spam="includeSpam = true"
      />
    </div>

    <ResearchBacklinkDomainPanel
      :domain="panel"
      :table="panelLinks"
      :blocked="blocked"
      @close="closePanel"
      @filter="filterByDomain"
    />
  </div>
</template>
