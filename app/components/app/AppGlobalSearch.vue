<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import {
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from "reka-ui";
import {
  createRemoteSearch,
  matchesSearch,
  moveActive,
  moveSection,
  navTargets,
  searchNotice,
} from "~/utils/global-search";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayDomain, displayUrl } from "~/utils/prototype-format";
import { sectionState } from "~/utils/section-state";
import {
  PROJECT_SEARCH_MAX_LENGTH,
  type ProjectSearchKeyword,
  type ProjectSearchResponse,
} from "~~/shared/types/project-search";

/* The search field of the header and the dialog it opens. Inside a property
   it asks for tracked keywords and pages; areas and properties are filtered
   from what the app already has. */
const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const { projectId, inProject, projectNav, globalNav, adminNav } = useAppNav();

const open = ref(false);
const query = ref("");
const activeKey = ref<string | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);

useEventListener("keydown", (event: KeyboardEvent) => {
  if (
    !(event.metaKey || event.ctrlKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "k"
  ) {
    return;
  }
  event.preventDefault();
  /* Not on top of another modal: closing would hand the focus to the button
     behind it. A popover is not one. */
  if (
    !open.value &&
    document.querySelector(
      '[role="dialog"][data-state="open"]:not([data-slot="popover-content"])',
    )
  ) {
    return;
  }
  open.value = true;
});

/* Everything bound to the instance comes before the await. */
const uid = useId();
const { projects, projectsStatus } = await useProjectData();

const listId = `${uid}-search-list`;
const optionId = (key: string) => `${uid}-search-${key}`;

const remote = createRemoteSearch((term) =>
  $fetch<ProjectSearchResponse>(
    `/api/projects/${encodeURIComponent(projectId.value!)}/search`,
    { query: { q: term } },
  ),
);

watch(query, (value) => {
  activeKey.value = null;
  if (projectId.value) remote.search(value);
});

function reset() {
  query.value = "";
  activeKey.value = null;
  remote.reset();
}

watch(open, (isOpen) => {
  if (!isOpen) reset();
});
watch(projectId, reset);
watch(
  () => route.fullPath,
  () => {
    open.value = false;
  },
);

/* There is no DialogTrigger, because ⌘K opens it too. */
function onCloseAutoFocus(event: Event) {
  event.preventDefault();
  trigger.value?.focus();
}

/* ── Entries ───────────────────────────────────────────────────────────── */

type Option = {
  key: string;
  label: string;
  icon: string;
  to: string;
  mono?: boolean;
  meta?: string;
};

type Group = { key: string; title: string; options: Option[]; more?: boolean };

const keywordMeta = (keyword: ProjectSearchKeyword) =>
  [
    t(`serp.device.${keyword.device === "mobile" ? "mobile" : "desktop"}`),
    keyword.languageCode,
    ...(keyword.active ? [] : [t("globalSearch.paused")]),
  ].join(" · ");

const results = computed(() =>
  inProject.value ? remote.state.value.data : null,
);

const remoteGroups = computed<Group[]>(() => {
  const data = results.value;
  if (!data) return [];

  return [
    {
      key: "keywords",
      title: t("globalSearch.keywords"),
      more: data.keywordsMore,
      options: data.keywords.map((keyword) => ({
        key: `keyword-${keyword.id}`,
        label: keyword.keyword,
        icon: "lucide:key-round",
        meta: keywordMeta(keyword),
        to: localePath(
          `/project/${projectId.value}/serp-tracking/rankings/${encodeURIComponent(keyword.id)}`,
        ),
      })),
    },
    {
      key: "pages",
      title: t("globalSearch.pages"),
      more: data.pagesMore,
      options: data.pages.map((page) => ({
        key: `page-${page.id}`,
        label: displayUrl(page.url),
        icon: "lucide:file-text",
        mono: true,
        to: localePath(projectPagePath(projectId.value!, page)),
      })),
    },
  ];
});

const propertiesState = computed(() =>
  sectionState(projectsStatus.value, projects.value),
);

const localGroups = computed<Group[]>(() => {
  const areas = navTargets(inProject.value ? projectNav.value : [], [
    ...globalNav.value,
    adminNav.value,
  ])
    .filter((target) => matchesSearch(query.value, target.label))
    .map((target) => ({
      key: `area-${target.to}`,
      label: target.label,
      icon: "lucide:arrow-right",
      to: target.to,
    }));

  const properties =
    inProject.value || propertiesState.value !== "ready"
      ? []
      : projects.value
          .filter((project) =>
            matchesSearch(query.value, project.name, project.domain),
          )
          .map((project) => ({
            key: `property-${project.id}`,
            label: displayDomain(project.domain),
            icon: "lucide:globe",
            meta: project.name,
            to: localePath(`/project/${project.id}`),
          }));

  /* Opens the dialog on the keyword list; nothing is tracked yet. */
  const actions = inProject.value
    ? [
        {
          key: "action-add-keyword",
          label: t("serp.rankings.addKeyword"),
          icon: "lucide:plus",
          to: localePath(
            `/project/${projectId.value}/serp-tracking/keywords?add=1`,
          ),
        },
      ].filter((action) => matchesSearch(query.value, action.label))
    : [];

  return [
    {
      key: "properties",
      title: t("globalSearch.properties"),
      options: properties,
    },
    {
      key: "areas",
      title: t(
        inProject.value ? "globalSearch.areasAndActions" : "globalSearch.areas",
      ),
      options: [...areas, ...actions],
    },
  ];
});

const countOptions = (groups: Group[]) =>
  groups.reduce((total, group) => total + group.options.length, 0);

const groups = computed(() =>
  [...remoteGroups.value, ...localGroups.value].filter(
    (group) => group.options.length > 0,
  ),
);
const options = computed(() => groups.value.flatMap((group) => group.options));

/* Kept by key: results that arrive above the chosen entry must not move the
   choice to another one. */
const activeOption = computed(
  () =>
    options.value.find((option) => option.key === activeKey.value) ??
    options.value[0] ??
    null,
);
const activeId = computed(() =>
  activeOption.value ? optionId(activeOption.value.key) : undefined,
);

const notice = computed(() =>
  searchNotice({
    inProject: inProject.value,
    query: query.value,
    localCount: countOptions(localGroups.value),
    remote: {
      status: remote.state.value.status,
      count: countOptions(remoteGroups.value),
    },
    properties: propertiesState.value,
  }),
);

const placeholder = computed(() =>
  t(
    inProject.value
      ? "globalSearch.placeholderProject"
      : "globalSearch.placeholderGlobal",
  ),
);

function activate(option: Option) {
  open.value = false;
  void navigateTo(option.to);
}

function choose(key: string | null) {
  activeKey.value = key;
  void nextTick(() => {
    if (!activeId.value) return;
    document
      .getElementById(activeId.value)
      ?.scrollIntoView({ block: "nearest" });
  });
}

function onKeydown(event: KeyboardEvent) {
  /* Enter and the arrows belong to an input method while it composes. */
  if (event.isComposing) return;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    choose(
      moveActive(
        options.value.map((option) => option.key),
        activeOption.value?.key ?? null,
        event.key === "ArrowDown" ? 1 : -1,
      ),
    );
    return;
  }

  /* With one section or none, Tab moves the focus as usual. Escape closes the
     dialog in every case. */
  if (event.key === "Tab" && groups.value.length > 1) {
    event.preventDefault();
    /* The focus trap listens for Tab on the dialog. */
    event.stopPropagation();
    choose(
      moveSection(
        groups.value.map((group) => group.options.map((option) => option.key)),
        activeOption.value?.key ?? null,
        event.shiftKey ? -1 : 1,
      ),
    );
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    if (activeOption.value) activate(activeOption.value);
  }
}
</script>

<template>
  <!-- Below `md` it never gets narrower than its button; the date pill gives
       way first. -->
  <div class="flex min-w-8 flex-1 justify-end md:min-w-0 md:justify-center">
    <button
      ref="trigger"
      type="button"
      class="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-fg-2 transition-colors hover:bg-hover hover:text-fg md:flex md:h-9 md:w-full md:max-w-[560px] md:shrink md:gap-2.5 md:border md:border-line md:bg-field md:pr-2 md:pl-3"
      :aria-label="placeholder"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      @click="open = true"
    >
      <Icon name="lucide:search" class="size-4 shrink-0" aria-hidden="true" />
      <span
        class="hidden min-w-0 flex-1 truncate text-left text-sm md:block"
        aria-hidden="true"
      >
        {{ placeholder }}
      </span>
      <span class="hidden shrink-0 gap-[3px] md:inline-flex" aria-hidden="true">
        <kbd
          v-for="key in ['⌘', 'K']"
          :key="key"
          class="grid h-5 min-w-5 place-items-center rounded-sm border border-dash font-sans text-[11px] font-medium text-fg-2"
        >
          {{ key }}
        </kbd>
      </span>
    </button>

    <DialogRoot v-model:open="open">
      <DialogPortal>
        <DialogOverlay
          class="fixed inset-0 z-50 bg-shell/70 backdrop-blur-sm"
        />
        <DialogContent
          class="fixed top-[10vh] left-1/2 z-50 flex max-h-[80dvh] w-[calc(100%-1.5rem)] max-w-[620px] -translate-x-1/2 flex-col overflow-hidden rounded-[14px] border border-overlay-line bg-overlay text-fg [box-shadow:var(--overlay-shadow)]"
          :aria-describedby="undefined"
          @close-auto-focus="onCloseAutoFocus"
        >
          <DialogTitle class="sr-only">
            {{ $t("globalSearch.title") }}
          </DialogTitle>

          <div class="flex items-center gap-2.5 border-b border-line px-4 py-3">
            <Icon
              name="lucide:search"
              class="size-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
            <input
              v-model="query"
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              :aria-controls="listId"
              :aria-activedescendant="activeId"
              :aria-label="placeholder"
              :placeholder="placeholder"
              :maxlength="PROJECT_SEARCH_MAX_LENGTH"
              autocomplete="off"
              spellcheck="false"
              class="min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-3"
              @keydown="onKeydown"
            />
            <button
              type="button"
              class="shrink-0 cursor-pointer rounded-sm px-1.5 py-0.5 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg"
              :aria-label="$t('globalSearch.close')"
              @click="open = false"
            >
              Esc
            </button>
          </div>

          <div class="min-h-0 overflow-y-auto">
            <div
              :id="listId"
              role="listbox"
              :aria-label="$t('globalSearch.title')"
            >
              <div
                v-for="group in groups"
                :key="group.key"
                role="group"
                :aria-labelledby="`${listId}-${group.key}`"
                class="px-2 pt-2 pb-1"
              >
                <div
                  :id="`${listId}-${group.key}`"
                  role="presentation"
                  class="px-2.5 py-1.5 text-xs text-fg-2"
                >
                  {{ group.title }}
                </div>
                <div
                  v-for="option in group.options"
                  :id="optionId(option.key)"
                  :key="option.key"
                  role="option"
                  :aria-selected="activeOption?.key === option.key"
                  class="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[14.5px]"
                  :class="activeOption?.key === option.key ? 'bg-active' : ''"
                  @mousemove="activeKey = option.key"
                  @mousedown.prevent
                  @click="activate(option)"
                >
                  <Icon
                    :name="option.icon"
                    class="size-4 shrink-0 text-fg-2"
                    aria-hidden="true"
                  />
                  <span
                    class="min-w-0 flex-1 truncate"
                    :class="option.mono ? 'font-mono text-[13px]' : ''"
                    :title="option.label"
                  >
                    {{ option.label }}
                  </span>
                  <span
                    v-if="option.meta"
                    class="max-w-[45%] shrink-0 truncate text-[13px] text-fg-2"
                  >
                    {{ option.meta }}
                  </span>
                </div>
                <div
                  v-if="group.more"
                  role="presentation"
                  class="px-2.5 py-1.5 text-[13px] text-fg-2"
                >
                  {{ $t("globalSearch.more") }}
                </div>
              </div>
            </div>
            <!-- Always there, so that a new text is announced. -->
            <p
              role="status"
              class="px-[18px] text-sm text-fg-2"
              :class="notice ? 'py-3' : ''"
            >
              {{ notice ? $t(`globalSearch.${notice}`) : "" }}
            </p>
          </div>

          <div
            class="flex flex-wrap gap-4 border-t border-line px-4 py-2.5 text-[12.5px] text-fg-2"
            aria-hidden="true"
          >
            <span>↑↓ {{ $t("globalSearch.hintSelect") }}</span>
            <span>↵ {{ $t("globalSearch.hintOpen") }}</span>
            <span v-if="groups.length > 1">
              Tab {{ $t("globalSearch.hintSection") }}
            </span>
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </div>
</template>
