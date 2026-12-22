<script setup lang="ts">
/* Target, scope, search button and the spam switch. */
import { BACKLINK_SCOPES } from "~/utils/backlinks-view";
import type { ResearchScope } from "~~/shared/utils/research-target";

const target = defineModel<string>("target", { required: true });
const scope = defineModel<ResearchScope>("scope", { required: true });
const includeSpam = defineModel<boolean>("includeSpam", { required: true });

defineProps<{
  disabled: boolean;
  /** "Geladen vor 12 Min. · 0,05 $" */
  meta: string | null;
  /** The answer on screen is past its cache time. */
  stale: boolean;
}>();

const emit = defineEmits<{ search: []; refresh: [] }>();

const { t } = useI18n();
</script>

<template>
  <RhCard>
    <form
      class="flex flex-wrap items-center gap-2.5"
      @submit.prevent="emit('search')"
    >
      <!-- A disabled default button keeps Enter from submitting. -->
      <AppCapabilityGate capability="project.spend">
        <template #locked><button type="submit" disabled hidden /></template>
      </AppCapabilityGate>
      <div
        class="flex h-[38px] min-w-0 flex-1 basis-64 items-center gap-2 rounded-md border border-line px-3.5 focus-within:border-ring"
      >
        <Icon
          name="lucide:globe"
          class="size-4 shrink-0 text-fg-3"
          aria-hidden="true"
        />
        <input
          v-model="target"
          type="text"
          autocomplete="off"
          spellcheck="false"
          class="min-w-0 flex-1 border-0 bg-transparent text-[14.5px] text-fg outline-none placeholder:text-fg-3"
          :aria-label="t('research.backlinks.head.target')"
          :placeholder="t('research.backlinks.head.placeholder')"
        />
      </div>
      <Select v-model="scope">
        <SelectTrigger
          :aria-label="t('research.backlinks.head.scope')"
          class="h-[38px] gap-2 rounded-md border-0 bg-raised px-3 text-[13.5px] text-fg shadow-none focus-visible:ring-0 max-sm:flex-1 dark:bg-raised dark:hover:bg-raised"
        >
          <span class="text-fg-3">{{
            t("research.backlinks.head.scope")
          }}</span>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem
            v-for="value in BACKLINK_SCOPES"
            :key="value"
            :value="value"
          >
            {{ t(`research.target.scope.${value}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
      <AppCapabilityGate
        capability="project.spend"
        :label="t('research.backlinks.head.search')"
        ><button
          type="submit"
          class="inline-flex h-[38px] cursor-pointer items-center gap-[7px] rounded-md bg-fg px-4 text-sm font-medium text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50"
          :disabled="disabled || !target.trim()"
        >
          <Icon name="lucide:search" class="size-4" aria-hidden="true" />
          {{ t("research.backlinks.head.search") }}
        </button></AppCapabilityGate
      >
      <p v-if="meta" class="ml-auto text-[13px] text-fg-3">
        {{ meta }}
        <AppCapabilityGate v-if="stale" capability="project.spend"
          ><button
            type="button"
            class="rh-link ml-1.5 cursor-pointer"
            :disabled="disabled"
            @click="emit('refresh')"
          >
            {{ t("research.backlinks.head.refetch") }}
          </button></AppCapabilityGate
        >
      </p>
    </form>

    <div class="mt-3 empty:hidden"><slot name="bar" /></div>

    <label
      class="mt-4 flex cursor-pointer items-center gap-3 border-t border-line-soft pt-3.5 text-sm text-fg"
    >
      <Switch v-model="includeSpam" />
      {{ t("research.backlinks.head.spam") }}
    </label>
    <div class="mt-3 empty:hidden"><slot name="spam-bar" /></div>
  </RhCard>
</template>
