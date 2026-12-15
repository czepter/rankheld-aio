<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import type {
  MeasureCreateBody,
  MeasurePatch,
} from "~/composables/useMeasureActions";
import { toIsoDay } from "~/utils/iso-day";
import {
  MEASURE_DESCRIPTION_MAX,
  MEASURE_MIN_DONE_ON,
  MEASURE_PRIORITIES,
  MEASURE_TITLE_MAX,
  type MeasureDto,
  type MeasurePriority,
  type MeasureStatus,
} from "~~/shared/types/measures";

/* Creates a measure or edits one. With a comparison the keyword and the page
   are those of the comparison and cannot be changed here. */
const props = defineProps<{
  projectId: string;
  measure?: MeasureDto | null;
  comparison?: { id: string; gapKey: string } | null;
  defaultTitle?: string;
  defaultKeywords?: string[];
  defaultPages?: string[];
  /** The project's domain: a typed path such as /galerie/ is read against it. */
  domain?: string;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{
  saved: [result: { measure: MeasureDto; created: boolean }];
}>();

useReturnFocus(open);

const busy = ref(false);
/* While it saves the sheet stays: an answer that comes after closing would be
   credited to whatever opens next. */
const sheetOpen = computed({
  get: () => open.value,
  set: (value) => {
    if (!value && busy.value) return;
    open.value = value;
  },
});

const { t } = useI18n();
const actions = useMeasureActions(props.projectId);
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

/* The stored status of a suggested or dismissed measure stays selectable. */
const FORM_STATUSES = ["planned", "in_progress", "done"] as const;
const NO_PRIORITY = "none";

const title = ref("");
const description = ref("");
const status = ref<MeasureStatus>("planned");
const priority = ref<MeasurePriority | typeof NO_PRIORITY>(NO_PRIORITY);
const doneOn = ref("");
const keywords = ref<string[]>([]);
const pages = ref<string[]>([]);
const error = ref("");
const keywordField = ref<{ commit: () => void } | null>(null);
const pageField = ref<{ commit: () => void } | null>(null);

const today = () => toIsoDay(new Date());
const editing = computed(() => props.measure ?? null);
const statusOptions = computed<MeasureStatus[]>(() => {
  const stored = editing.value?.status;
  return stored && !FORM_STATUSES.some((status) => status === stored)
    ? [stored, ...FORM_STATUSES]
    : [...FORM_STATUSES];
});

/* Suggestions come from what the project already knows. */
const keywordOptions = ref<string[]>([]);
const pageOptions = ref<string[]>([]);
let loaded = false;
async function loadSuggestions() {
  if (loaded) return;
  loaded = true;
  const [keywordList, pageList] = await Promise.allSettled([
    $fetch<{ keywords: { keyword: string }[] }>(`${base}/tracked-keywords`),
    $fetch<{ pages: { id: string; url: string }[] }>(`${base}/pages/options`),
  ]);
  if (keywordList.status === "fulfilled") {
    keywordOptions.value = [
      ...new Set(keywordList.value.keywords.map((entry) => entry.keyword)),
    ];
  }
  if (pageList.status === "fulfilled") {
    pageOptions.value = pageList.value.pages.map((page) => page.url);
  }
  loaded =
    keywordList.status === "fulfilled" || pageList.status === "fulfilled";
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    const measure = props.measure;
    title.value = measure?.title ?? props.defaultTitle ?? "";
    description.value = measure?.description ?? "";
    status.value = measure?.status ?? "planned";
    priority.value = measure?.priority ?? NO_PRIORITY;
    doneOn.value = measure?.doneOn ?? today();
    keywords.value = measure
      ? measure.keywords.map((keyword) => keyword.text)
      : [...(props.defaultKeywords ?? [])];
    pages.value = measure
      ? measure.pages.map((page) => page.url)
      : [...(props.defaultPages ?? [])];
    error.value = "";
    busy.value = false;
    if (!props.comparison) void loadSuggestions();
  },
  { immediate: true },
);

function pathOf(url: string) {
  try {
    const { pathname, search, host } = new URL(url);
    const path = `${pathname}${search}`;
    return path === "/" ? `${host.replace(/^www\./i, "")}/` : path || url;
  } catch {
    return url;
  }
}

/* The address a typed path belongs to: that of the known pages, else the
   project's domain. */
function resolvePage(typed: string) {
  if (!typed.startsWith("/")) return typed;
  let origin = "";
  try {
    origin = new URL(pageOptions.value[0] ?? "").origin;
  } catch {
    origin = props.domain ? `https://${props.domain}` : "";
  }
  return `${origin}${typed}`;
}

const trimmedTitle = computed(() => title.value.trim());
const canSave = computed(
  () =>
    trimmedTitle.value.length > 0 &&
    !/[\r\n]/.test(title.value) &&
    !busy.value &&
    (status.value !== "done" || doneOn.value !== ""),
);

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

function patchBody(measure: MeasureDto): MeasurePatch {
  const body: MeasurePatch = {};
  if (trimmedTitle.value !== measure.title) body.title = trimmedTitle.value;
  if (description.value.trim() !== measure.description) {
    body.description = description.value.trim();
  }
  const statusChanged = status.value !== measure.status;
  if (statusChanged && status.value !== "suggested") {
    body.status = status.value;
  }
  const nextPriority = priority.value === NO_PRIORITY ? null : priority.value;
  if (nextPriority !== measure.priority) body.priority = nextPriority;
  if (
    status.value === "done" &&
    (statusChanged || doneOn.value !== measure.doneOn)
  ) {
    body.doneOn = doneOn.value;
  }
  if (
    !same(
      keywords.value,
      measure.keywords.map((keyword) => keyword.text),
    )
  ) {
    body.keywords = keywords.value;
  }
  if (
    !same(
      pages.value,
      measure.pages.map((page) => page.url),
    )
  ) {
    body.pages = pages.value;
  }
  return body;
}

function createBody(): MeasureCreateBody {
  const body: MeasureCreateBody = {
    title: trimmedTitle.value,
    description: description.value.trim(),
    status:
      status.value === "done" || status.value === "in_progress"
        ? status.value
        : "planned",
    priority: priority.value === NO_PRIORITY ? null : priority.value,
  };
  if (body.status === "done") body.doneOn = doneOn.value;
  if (props.comparison) {
    body.comparison = props.comparison;
  } else {
    body.keywords = keywords.value;
    body.pages = pages.value;
  }
  return body;
}

async function save() {
  if (!canSave.value) return;
  keywordField.value?.commit();
  pageField.value?.commit();
  busy.value = true;
  error.value = "";
  try {
    const measure = editing.value;
    if (measure) {
      const body = patchBody(measure);
      if (Object.keys(body).length === 0) {
        open.value = false;
        return;
      }
      emit("saved", {
        measure: await actions.patch(measure.id, body),
        created: false,
      });
    } else {
      emit("saved", await actions.create(createBody()));
    }
    open.value = false;
  } catch (saveError) {
    console.error("Failed to save measure", saveError);
    error.value = t("measures.form.saveError");
  } finally {
    busy.value = false;
  }
}

const inputClass =
  "w-full min-w-0 rounded-md border border-line bg-card px-3 text-sm text-fg outline-none placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring";
const selectClass =
  "h-[34px] w-full rounded-md border-line bg-card px-3 text-sm shadow-none";
</script>

<template>
  <Sheet v-model:open="sheetOpen">
    <SheetContent
      side="right"
      :close-label="$t('detail.common.close')"
      :aria-describedby="undefined"
      class="w-full max-w-full gap-0 overflow-hidden border-line bg-overlay p-0 text-fg sm:max-w-[520px]"
    >
      <SheetTitle
        class="px-5 pt-[26px] pr-12 font-serif text-2xl font-normal text-fg sm:px-7 sm:pr-14"
      >
        {{
          editing
            ? $t("measures.form.editTitle")
            : $t("measures.form.createTitle")
        }}
      </SheetTitle>

      <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
        <div
          class="grid flex-1 content-start gap-5 overflow-y-auto px-5 py-5 sm:px-7"
        >
          <label class="grid gap-1.5 text-sm">
            <span class="font-medium">{{ $t("measures.form.title") }}</span>
            <input
              v-model="title"
              type="text"
              :maxlength="MEASURE_TITLE_MAX"
              autocomplete="off"
              required
              :placeholder="$t('measures.form.titlePlaceholder')"
              :class="[inputClass, 'h-[34px]']"
            />
          </label>

          <label class="grid gap-1.5 text-sm">
            <span class="font-medium">{{
              $t("measures.form.description")
            }}</span>
            <textarea
              v-model="description"
              rows="4"
              :maxlength="MEASURE_DESCRIPTION_MAX"
              :placeholder="$t('measures.form.descriptionPlaceholder')"
              :class="[inputClass, 'resize-y py-2']"
            />
          </label>

          <div class="grid grid-cols-2 gap-3">
            <div class="grid gap-1.5 text-sm">
              <span id="measure-status" class="font-medium">
                {{ $t("measures.form.status") }}
              </span>
              <Select v-model="status">
                <SelectTrigger
                  aria-labelledby="measure-status"
                  :class="selectClass"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="option in statusOptions"
                    :key="option"
                    :value="option"
                  >
                    {{ $t(`measures.status.${option}`) }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="grid gap-1.5 text-sm">
              <span id="measure-priority" class="font-medium">
                {{ $t("measures.form.priority") }}
              </span>
              <Select v-model="priority">
                <SelectTrigger
                  aria-labelledby="measure-priority"
                  :class="selectClass"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="option in [NO_PRIORITY, ...MEASURE_PRIORITIES]"
                    :key="option"
                    :value="option"
                  >
                    {{ $t(`measures.priority.${option}`) }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <label v-if="status === 'done'" class="grid gap-1.5 text-sm">
            <span class="font-medium">{{ $t("measures.form.doneOn") }}</span>
            <input
              v-model="doneOn"
              type="date"
              required
              :min="MEASURE_MIN_DONE_ON"
              :max="today()"
              :class="[inputClass, 'h-[34px] max-w-[200px]']"
            />
          </label>

          <section v-if="comparison" class="grid gap-2 text-sm">
            <h3 class="font-medium">{{ $t("measures.form.affects") }}</h3>
            <p
              v-for="keyword in defaultKeywords ?? []"
              :key="keyword"
              class="flex items-center gap-2.5"
            >
              <Icon
                name="lucide:key-round"
                class="size-3.5 shrink-0 text-fg-3"
                aria-hidden="true"
              />
              {{ keyword }}
            </p>
            <p
              v-for="page in defaultPages ?? []"
              :key="page"
              class="flex items-center gap-2.5 font-mono text-[13px]"
            >
              <Icon
                name="lucide:file"
                class="size-3.5 shrink-0 text-fg-3"
                aria-hidden="true"
              />
              <span class="break-all">{{ pathOf(page) }}</span>
            </p>
          </section>
          <template v-else>
            <AppMeasureTokenField
              id="measure-keywords"
              ref="keywordField"
              v-model="keywords"
              :label="$t('measures.form.keywords')"
              :placeholder="$t('measures.form.keywordSearch')"
              :suggestions="keywordOptions"
              :max="50"
            />
            <AppMeasureTokenField
              id="measure-pages"
              ref="pageField"
              v-model="pages"
              :label="$t('measures.form.pages')"
              :placeholder="$t('measures.form.pageSearch')"
              :suggestions="pageOptions"
              :format="pathOf"
              :resolve="resolvePage"
              :max="50"
            />
          </template>

          <p v-if="error" class="text-sm text-red" role="alert">{{ error }}</p>
        </div>

        <div
          class="flex flex-wrap justify-between gap-2 border-t border-line px-5 py-4 sm:px-7"
        >
          <RhButton variant="secondary" :disabled="busy" @click="open = false">
            {{ $t("measures.form.cancel") }}
          </RhButton>
          <RhButton type="submit" :disabled="!canSave">
            {{
              editing ? $t("measures.form.save") : $t("measures.form.create")
            }}
          </RhButton>
        </div>
      </form>
    </SheetContent>
  </Sheet>
</template>
