<script setup lang="ts">
import { apiError } from "~/utils/analytics-ui";
import { copyTextToClipboard } from "~/utils/copy-to-clipboard";
import {
  linksOfPage,
  SHARE_AREA_LIST,
  shareLinkHistory,
  shareLinkSummary,
} from "~/utils/share-links";
import {
  SHARE_EXPIRY_DAYS,
  SHARE_LOCALES,
  SHARE_PERIOD_DAYS,
  type CreateShareLinkRequest,
  type CreateShareLinkResponse,
  type ShareArea,
  type ShareLink,
  type ShareLinkListResponse,
  type ShareLocale,
  type ShareView,
} from "~~/shared/types/share";

/*
 * Creates a public link to one page or to areas of the project and lists the
 * open ones. The answer to a create carries the address exactly once: it lives
 * here until the dialog closes and nowhere else.
 */
const props = defineProps<{
  open: boolean;
  projectId: string;
  /** "project" leaves no choice of content. */
  view: ShareView;
  targetId?: string;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  /** A link was created or revoked. */
  changed: [];
}>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const id = useId();
const url = () =>
  `/api/projects/${encodeURIComponent(props.projectId)}/share-links`;

const scope = ref("page");
const areas = ref<ShareArea[]>([]);
const period = ref("90");
const expiry = ref("90");
const language = ref<string>("de");
const pending = ref(false);
/* "limit" is answered with a way out, so it is not just a sentence. */
const failure = ref<"limit" | "failed" | null>(null);
const limit = ref(0);
const created = ref<CreateShareLinkResponse | null>(null);
const copied = ref(false);
const copyFailed = ref(false);
const links = ref<ShareLink[] | null>(null);
const listFailed = ref(false);
const revoking = ref<ShareLink | null>(null);

const resultBox = ref<HTMLElement | null>(null);
const listHeading = ref<HTMLElement | null>(null);
const title = ref<HTMLElement | null>(null);

/* The track over the whole width, the choices sharing it. */
const SEGMENTS =
  "!flex w-full flex-wrap [&>button]:flex-auto [&>button]:justify-center";
/* The two-option field splits the track in halves, whatever the labels. */
const HALVES =
  "!flex w-full [&>button]:flex-1 [&>button]:basis-0 [&>button]:justify-center";

const scopeOptions = computed(() =>
  ["page", "project"].map((value) => ({
    value,
    label: t(`sharing.scope.${value}`),
  })),
);
const project = computed(
  () => props.view === "project" || scope.value === "project",
);
const shared = computed<ShareView>(() =>
  project.value ? "project" : props.view,
);
const sharedTarget = computed(() =>
  project.value ? undefined : props.targetId,
);
const incomplete = computed(() => project.value && areas.value.length === 0);

function tick(area: ShareArea, on: boolean) {
  areas.value = SHARE_AREA_LIST.filter((item) =>
    item === area ? on : areas.value.includes(item),
  );
}

const periodOptions = computed(() =>
  SHARE_PERIOD_DAYS.map((days) => ({
    value: String(days),
    label: t(`sharing.period.${days}`),
  })),
);
const expiryOptions = computed(() => [
  ...SHARE_EXPIRY_DAYS.map((days) => ({
    value: String(days),
    label: t(`sharing.period.${days}`),
  })),
  { value: "none", label: t("sharing.expiryNone") },
]);
const languageOptions = computed(() =>
  SHARE_LOCALES.map((value) => ({
    value,
    label: t(`sharing.language.${value}`),
  })),
);

const pageLinks = computed(() =>
  linksOfPage(links.value ?? [], shared.value, sharedTarget.value),
);
const address = computed(() => created.value?.url ?? "");

/* Counts openings, so an answer that comes back late is not shown in the next
   one. */
let session = 0;
/* Only the newest list request answers: an older one may resolve later. */
let listing = 0;

async function loadLinks() {
  const asked = session;
  const request = ++listing;
  listFailed.value = false;
  links.value = null;
  try {
    const answer = await $fetch<ShareLinkListResponse>(url());
    if (asked === session && request === listing) links.value = answer.links;
  } catch {
    if (asked === session && request === listing) listFailed.value = true;
  }
}

function reset() {
  session += 1;
  scope.value = "page";
  areas.value = ["serp_tracking", "onpage"];
  period.value = "90";
  expiry.value = "90";
  language.value = locale.value === "en" ? "en" : "de";
  failure.value = null;
  created.value = null;
  copied.value = false;
  copyFailed.value = false;
  links.value = null;
  listFailed.value = false;
  revoking.value = null;
}

watch(
  () => [props.open, props.view, props.targetId],
  () => {
    reset();
    if (props.open) void loadLinks();
  },
  { immediate: true },
);

async function create() {
  if (pending.value || incomplete.value) return;
  pending.value = true;
  failure.value = null;
  const asked = session;
  const body: CreateShareLinkRequest = {
    view: shared.value,
    ...(sharedTarget.value ? { targetId: sharedTarget.value } : {}),
    ...(project.value ? { areas: areas.value } : {}),
    periodDays: Number(period.value) as CreateShareLinkRequest["periodDays"],
    expiresInDays:
      expiry.value === "none"
        ? null
        : (Number(expiry.value) as CreateShareLinkRequest["expiresInDays"]),
    locale: language.value as ShareLocale,
  };
  try {
    const answer = await $fetch<CreateShareLinkResponse>(url(), {
      method: "POST",
      body,
    });
    emit("changed");
    if (asked !== session) {
      /* The link exists although its address is lost: the list of the
         reopened dialog must name it, so it can be revoked. */
      if (props.open) void loadLinks();
      return;
    }
    created.value = answer;
    /* The list asked for on opening may answer with the new link already. */
    if (links.value) {
      links.value = [
        answer.link,
        ...links.value.filter((link) => link.cuid !== answer.link.cuid),
      ];
    } else void loadLinks();
    /* The button that had the focus is gone. */
    await nextTick();
    resultBox.value?.querySelector?.("button")?.focus();
  } catch (error) {
    if (asked !== session) return;
    const { code, data } = apiError(error);
    limit.value = Number(data.limit);
    failure.value = code === "share_link_limit" ? "limit" : "failed";
  } finally {
    pending.value = false;
  }
}

async function copy() {
  if (!address.value) return;
  try {
    await copyTextToClipboard(address.value);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copyFailed.value = true;
  }
}

/* The row that asked is gone after a revoke, so the focus would drop. */
let removed = false;
function ask(link: ShareLink) {
  removed = false;
  revoking.value = link;
}
function drop(cuid: string) {
  removed = true;
  emit("changed");
  links.value = links.value?.filter((link) => link.cuid !== cuid) ?? null;
  /* The address just shown is of no use any more. */
  if (created.value?.link.cuid === cuid) {
    created.value = null;
  }
}
function returnFocus(event: Event) {
  if (!removed) return;
  event.preventDefault();
  const target = listHeading.value ?? title.value;
  target?.focus();
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-[560px] flex-col gap-0 overflow-y-auto rounded-[14px] border-overlay-line bg-overlay px-[26px] py-6 shadow-md"
      :aria-describedby="undefined"
    >
      <DialogHeader class="pr-8">
        <DialogTitle>
          <span
            ref="title"
            tabindex="-1"
            class="font-serif text-[23px] leading-tight font-normal text-fg"
          >
            {{
              t(
                created
                  ? "sharing.createdTitle"
                  : view === "project"
                    ? "sharing.projectTitle"
                    : "sharing.dialogTitle",
              )
            }}
          </span>
        </DialogTitle>
      </DialogHeader>

      <div v-if="created" ref="resultBox" class="mt-4">
        <div class="flex flex-wrap gap-2">
          <!-- Input wraps its field in a full-width box, so the box beside
               the button has to be this one. -->
          <div class="min-w-0 flex-[1_1_220px]">
            <Input
              :model-value="address"
              readonly
              :aria-label="t('sharing.address')"
              :aria-describedby="`${id}-once`"
              class="font-mono text-[12.5px]"
            />
          </div>
          <RhButton @click="copy">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            {{ t(copied ? "sharing.copied" : "sharing.copy") }}
          </RhButton>
        </div>
        <p :id="`${id}-once`" class="mt-2 text-[13px] text-amber">
          {{ t("sharing.once") }}
        </p>
        <p class="sr-only" role="status">
          {{ copied ? t("sharing.copiedStatus") : "" }}
        </p>
        <p v-if="copyFailed" class="mt-1 text-sm text-red" role="alert">
          {{ t("sharing.copyFailed") }}
        </p>
      </div>

      <div v-else :aria-busy="pending">
        <div v-if="view !== 'project'" class="mt-4">
          <p class="mb-1.5 text-[13.5px] text-fg" aria-hidden="true">
            {{ t("sharing.scopeLabel") }}
          </p>
          <RhSegmented
            v-model="scope"
            :options="scopeOptions"
            :label="t('sharing.scopeLabel')"
            :class="HALVES"
          />
        </div>
        <ul v-if="project" class="mt-2 divide-y divide-line-soft">
          <li v-for="area in SHARE_AREA_LIST" :key="area">
            <label class="flex cursor-pointer items-start gap-3 py-3">
              <Checkbox
                :model-value="areas.includes(area)"
                :aria-labelledby="`${id}-${area}`"
                :aria-describedby="`${id}-${area}-hint`"
                class="mt-px"
                @update:model-value="tick(area, $event)"
              />
              <span class="min-w-0">
                <span :id="`${id}-${area}`" class="block text-sm text-fg">
                  {{ t(`sharing.area.${area}.name`) }}
                </span>
                <span
                  :id="`${id}-${area}-hint`"
                  class="block text-[13px] text-fg-2"
                >
                  {{ t(`sharing.area.${area}.hint`) }}
                </span>
              </span>
            </label>
          </li>
        </ul>
        <div class="mt-4">
          <p class="mb-1.5 text-[13.5px] text-fg" aria-hidden="true">
            {{ t("sharing.periodLabel") }}
          </p>
          <RhSegmented
            v-model="period"
            :options="periodOptions"
            :label="t('sharing.periodLabel')"
            :class="SEGMENTS"
          />
        </div>
        <div class="mt-4">
          <p class="mb-1.5 text-[13.5px] text-fg" aria-hidden="true">
            {{ t("sharing.expiryLabel") }}
          </p>
          <RhSegmented
            v-model="expiry"
            :options="expiryOptions"
            :label="t('sharing.expiryLabel')"
            :class="SEGMENTS"
          />
        </div>
        <div class="mt-4">
          <p class="mb-1.5 text-[13.5px] text-fg" aria-hidden="true">
            {{ t("sharing.languageLabel") }}
          </p>
          <RhSegmented
            v-model="language"
            :options="languageOptions"
            :label="t('sharing.languageLabel')"
            :class="SEGMENTS"
          />
        </div>

        <p v-if="failure" class="mt-4 text-sm text-red" role="alert">
          <template v-if="failure === 'limit'">
            {{ t("sharing.limit", { limit }) }}
            <NuxtLink
              :to="localePath(`/project/${projectId}/settings/sharing`)"
              class="rh-link"
              @click="emit('update:open', false)"
            >
              {{ t("sharing.manage") }}
            </NuxtLink>
          </template>
          <template v-else>{{ t("sharing.createFailed") }}</template>
        </p>

        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <RhButton variant="secondary" @click="emit('update:open', false)">
            {{ t("sharing.cancel") }}
          </RhButton>
          <RhButton :disabled="pending || incomplete" @click="create">
            {{ t("sharing.create") }}
          </RhButton>
        </div>
      </div>

      <p v-if="listFailed" class="mt-5 text-sm text-fg-2" role="alert">
        {{ t("sharing.loadFailed") }}
        <button type="button" class="rh-link cursor-pointer" @click="loadLinks">
          {{ t("sharing.retry") }}
        </button>
      </p>
      <p
        v-else-if="links === null"
        class="mt-5 text-sm text-fg-2"
        role="status"
      >
        {{ t("sharing.loading") }}
      </p>
      <section
        v-else-if="pageLinks.length > 0"
        class="mt-[22px] border-t border-line pt-4"
      >
        <h3
          ref="listHeading"
          tabindex="-1"
          class="text-[15px] font-medium text-fg"
        >
          {{ t(project ? "sharing.projectLinks" : "sharing.pageLinks") }}
        </h3>
        <ul class="mt-1 divide-y divide-line-soft">
          <li
            v-for="link in pageLinks"
            :key="link.cuid"
            class="flex items-center gap-3.5 py-2.5 last:pb-0"
          >
            <div class="min-w-0 flex-1">
              <p class="text-sm text-fg">
                {{ shareLinkSummary(t, locale, link) }}
              </p>
              <p class="mt-0.5 text-[13px] text-fg-2">
                {{ shareLinkHistory(t, locale, link) }}
              </p>
            </div>
            <button
              type="button"
              class="cursor-pointer text-[13.5px] text-red underline underline-offset-[3px]"
              :aria-label="
                t('sharing.revokeNamed', {
                  name: shareLinkSummary(t, locale, link),
                })
              "
              @click="ask(link)"
            >
              {{ t("sharing.revoke") }}
            </button>
          </li>
        </ul>
      </section>

      <div v-if="created" class="mt-5 flex justify-end">
        <RhButton variant="secondary" @click="emit('update:open', false)">
          {{ t("sharing.done") }}
        </RhButton>
      </div>

      <AppShareRevokeDialog
        :project-id="projectId"
        :link="revoking"
        :lead="revoking ? shareLinkSummary(t, locale, revoking) : ''"
        @close="revoking = null"
        @revoked="drop"
        @closed="returnFocus"
      />
    </DialogContent>
  </Dialog>
</template>
