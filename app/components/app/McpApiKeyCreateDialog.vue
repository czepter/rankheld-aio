<script setup lang="ts">
import {
  apiKeyValidityChoices,
  defaultApiKeyScopes,
} from "~/utils/mcp-api-keys";
import type {
  McpApiKeyCreateResponse,
  McpApiKeyOptionsResponse,
} from "~~/shared/utils/mcp-api-keys";

/* The button and its two steps: the form, then the secret, which exists here
   only until the dialog closes. The dialog owns the button, so that closing
   returns the focus to it. */
const emit = defineEmits<{ created: [] }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();

const open = ref(false);
const step = ref<"form" | "key">("form");
const secret = ref("");
const options = ref<McpApiKeyOptionsResponse | null>(null);
const optionsFailed = ref(false);
const name = ref("");
const projectMode = ref<"all" | "selected">("all");
const projectIds = ref<string[]>([]);
const days = ref(0);
const scopes = ref<string[]>([]);
const submitting = ref(false);
const failed = ref(false);
const keyRow = ref<HTMLElement | null>(null);

const validityChoices = computed(() =>
  options.value
    ? apiKeyValidityChoices(
        options.value.defaultExpiryDays,
        options.value.maxExpiryDays,
      )
    : [],
);

const canSubmit = computed(
  () =>
    !submitting.value &&
    name.value.trim().length > 0 &&
    scopes.value.length > 0 &&
    (projectMode.value === "all" || projectIds.value.length > 0),
);

async function loadOptions() {
  options.value = null;
  optionsFailed.value = false;
  try {
    const loaded = await $fetch<McpApiKeyOptionsResponse>(
      "/api/account/mcp/keys/options",
    );
    days.value = loaded.defaultExpiryDays;
    scopes.value = defaultApiKeyScopes(loaded.scopes);
    options.value = loaded;
  } catch {
    optionsFailed.value = true;
  }
}

watch(open, (isOpen) => {
  secret.value = "";
  /* The step stays while the dialog fades out. */
  if (!isOpen) return;
  step.value = "form";
  name.value = "";
  projectMode.value = "all";
  projectIds.value = [];
  failed.value = false;
  loadOptions();
});

function setOpen(next: boolean) {
  /* A request in flight would deliver its key to a closed dialog. */
  if (!next && submitting.value) return;
  if (!next) secret.value = "";
  open.value = next;
}

/* A stray click next to the dialog must not throw the key away. */
function onInteractOutside(event: Event) {
  if (step.value === "key") event.preventDefault();
}

async function submit() {
  if (!options.value || !canSubmit.value) return;
  submitting.value = true;
  failed.value = false;
  try {
    const { key } = await $fetch<McpApiKeyCreateResponse>(
      "/api/account/mcp/keys",
      {
        method: "POST",
        body: {
          name: name.value.trim(),
          scopes: scopes.value,
          projects: projectMode.value === "all" ? "all" : projectIds.value,
          expiresInDays: days.value,
        },
      },
    );
    secret.value = key;
    step.value = "key";
    emit("created");
    await nextTick();
    keyRow.value?.querySelector?.("button")?.focus();
  } catch {
    failed.value = true;
  } finally {
    submitting.value = false;
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(secret.value);
    $toast.success(t("account.mcp.copied"));
  } catch {
    $toast.error(t("account.mcp.copyFailed"));
  }
}

const scopeLabel = (scope: string) => scope.replace(/^rankheld:/, "");
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogTrigger as-child>
      <Button size="sm">
        <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
        {{ $t("account.mcp.apiKeys.create") }}
      </Button>
    </DialogTrigger>
    <DialogContent
      class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md grid-cols-[minmax(0,1fr)] overflow-y-auto"
      v-bind="step === 'form' ? { 'aria-describedby': undefined } : {}"
      @interact-outside="onInteractOutside"
    >
      <template v-if="step === 'key'">
        <DialogHeader>
          <DialogTitle>
            {{ $t("account.mcp.apiKeys.dialog.createdTitle") }}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription
          class="flex items-center gap-2 rounded-md bg-amber-bg px-3 py-2 text-amber"
        >
          <Icon
            name="lucide:triangle-alert"
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          {{ $t("account.mcp.apiKeys.dialog.onlyOnce") }}
        </DialogDescription>
        <div ref="keyRow" class="flex gap-2">
          <Input
            :model-value="secret"
            readonly
            autocomplete="off"
            spellcheck="false"
            class="font-mono md:text-xs"
            :aria-label="$t('account.mcp.apiKeys.dialog.key')"
          />
          <Button type="button" variant="outline" @click="copy">
            <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
            {{ $t("account.mcp.copy") }}
          </Button>
        </div>
        <DialogFooter>
          <Button type="button" @click="setOpen(false)">
            {{ $t("account.mcp.apiKeys.dialog.done") }}
          </Button>
        </DialogFooter>
      </template>

      <template v-else>
        <DialogHeader>
          <DialogTitle>
            {{ $t("account.mcp.apiKeys.dialog.title") }}
          </DialogTitle>
        </DialogHeader>

        <div v-if="optionsFailed" class="grid justify-items-start gap-3">
          <p class="text-sm text-destructive" role="alert">
            {{ $t("account.mcp.apiKeys.dialog.failed") }}
          </p>
          <Button type="button" variant="outline" @click="loadOptions">
            {{ $t("account.mcp.apiKeys.retry") }}
          </Button>
        </div>
        <Spinner v-else-if="!options" class="mx-auto size-5" />

        <form v-else class="grid gap-4" @submit.prevent="submit">
          <label class="grid gap-1.5 text-sm">
            <span class="text-muted-foreground">
              {{ $t("account.mcp.apiKeys.dialog.name") }}
            </span>
            <Input
              v-model="name"
              required
              autocomplete="off"
              :maxlength="options.maxNameLength"
            />
          </label>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="grid content-start gap-1.5 text-sm">
              <label for="api-key-projects" class="text-muted-foreground">
                {{ $t("account.mcp.apiKeys.dialog.projects") }}
              </label>
              <Select v-model="projectMode">
                <SelectTrigger id="api-key-projects" class="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {{ $t("account.mcp.apiKeys.dialog.allProjects") }}
                  </SelectItem>
                  <SelectItem value="selected">
                    {{ $t("account.mcp.apiKeys.dialog.selectedProjects") }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="grid content-start gap-1.5 text-sm">
              <label for="api-key-validity" class="text-muted-foreground">
                {{ $t("account.mcp.apiKeys.dialog.validity") }}
              </label>
              <Select
                :model-value="String(days)"
                @update:model-value="(value) => (days = Number(value))"
              >
                <SelectTrigger id="api-key-validity" class="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="choice in validityChoices"
                    :key="choice"
                    :value="String(choice)"
                  >
                    {{
                      $t(
                        "account.mcp.apiKeys.dialog.days",
                        { count: choice },
                        choice,
                      )
                    }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <fieldset v-if="projectMode === 'selected'" class="min-w-0">
            <legend class="sr-only">
              {{ $t("account.mcp.apiKeys.dialog.selectedProjects") }}
            </legend>
            <div class="max-h-40 overflow-y-auto">
              <label
                v-for="project in options.projects"
                :key="project.cuid"
                class="flex items-center gap-2 py-1.5 text-sm"
                :title="project.rootUrl"
              >
                <input
                  v-model="projectIds"
                  type="checkbox"
                  class="size-4 shrink-0"
                  :value="project.cuid"
                />
                <span class="min-w-0 truncate">{{ project.name }}</span>
              </label>
            </div>
          </fieldset>

          <fieldset class="min-w-0">
            <legend class="mb-1 text-sm text-muted-foreground">
              {{ $t("account.mcp.apiKeys.dialog.scopes") }}
            </legend>
            <label
              v-for="option in options.scopes"
              :key="option.scope"
              class="flex min-h-9 items-center gap-2 border-b border-border text-sm last:border-b-0"
            >
              <input
                v-model="scopes"
                type="checkbox"
                class="size-4 shrink-0"
                :value="option.scope"
              />
              <span class="min-w-0 font-mono text-xs break-all">
                {{ scopeLabel(option.scope) }}
              </span>
              <RhChip v-if="option.paid" tone="warn" class="ml-auto">
                {{ $t("account.mcp.apiKeys.dialog.paid") }}
              </RhChip>
            </label>
          </fieldset>

          <p v-if="failed" class="text-sm text-destructive" role="alert">
            {{ $t("account.mcp.apiKeys.dialog.failed") }}
          </p>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              :disabled="submitting"
              @click="setOpen(false)"
            >
              {{ $t("detail.common.cancel") }}
            </Button>
            <Button type="submit" :disabled="!canSubmit" :loading="submitting">
              {{ $t("account.mcp.apiKeys.create") }}
            </Button>
          </DialogFooter>
        </form>
      </template>
    </DialogContent>
  </Dialog>
</template>
