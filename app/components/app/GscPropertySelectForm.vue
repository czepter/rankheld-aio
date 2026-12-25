<script setup lang="ts">
import { GSC_BACKFILL_MAX_MONTHS } from "~~/shared/utils/gsc-backfill";

type GscSite = {
  siteUrl: string;
  permissionLevel: string;
  propertyType: string;
  verified: boolean;
};

defineProps<{
  /** The app view has its own page heading above the card. */
  headingTag: "h1" | "h2";
  backfillMonths: number;
  error: unknown;
  loading: boolean;
  pending: boolean;
  returnPath: string;
  selectedSiteUrl: string;
  /** Starts Google's sign-in again with its account chooser. */
  switchAccountHref: string;
  verifiedSites: GscSite[];
}>();

defineEmits<{
  reload: [];
  submit: [];
  "update:backfillMonths": [value: number];
  "update:selectedSiteUrl": [value: string];
}>();

const { t } = useI18n();

const PROPERTY_TYPE_KEYS: Record<string, string> = {
  domain: "gscSelect.propertyType.domain",
  "url-prefix": "gscSelect.propertyType.urlPrefix",
};
const PERMISSION_KEYS: Record<string, string> = {
  siteOwner: "gscSelect.permission.siteOwner",
  siteFullUser: "gscSelect.permission.siteFullUser",
  siteRestrictedUser: "gscSelect.permission.siteRestrictedUser",
};

/** An unknown value of Google's is shown as it came. */
const named = (keys: Record<string, string>, value: string) =>
  keys[value] ? t(keys[value]) : value;
</script>

<template>
  <div class="prototype-card min-w-0 overflow-hidden p-5">
    <div class="mb-4 flex min-w-0 items-center justify-between gap-3">
      <component
        :is="headingTag"
        class="min-w-0 text-base font-semibold text-foreground"
      >
        {{ $t("gscSelect.heading") }}
      </component>
      <NuxtLink
        :to="returnPath"
        class="shrink-0 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        {{ $t("detail.common.cancel") }}
      </NuxtLink>
    </div>

    <div
      v-if="pending"
      role="status"
      class="py-8 text-sm text-muted-foreground"
    >
      {{ $t("gscSelect.loading") }}
    </div>

    <div v-else-if="error" class="space-y-4 py-8">
      <p role="alert" class="text-sm text-destructive">
        {{ $t("gscSelect.failed") }}
      </p>
      <Button type="button" variant="outline" @click="$emit('reload')">
        {{ $t("gscSelect.reload") }}
      </Button>
    </div>

    <div v-else-if="!verifiedSites.length" class="space-y-4 py-8">
      <p class="text-sm text-muted-foreground">
        {{ $t("gscSelect.empty") }}
      </p>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Button as-child variant="outline">
          <a :href="switchAccountHref" data-gsc-switch-account>
            {{ $t("gscSelect.switchAccount") }}
          </a>
        </Button>
        <a
          href="https://search.google.com/search-console"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm font-medium text-foreground underline underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ $t("gscSelect.openSearchConsole") }}
        </a>
      </div>
    </div>

    <form v-else class="space-y-5" @submit.prevent="$emit('submit')">
      <fieldset class="min-w-0">
        <legend class="mb-2 text-xs font-medium text-muted-foreground">
          {{ $t("gscSelect.property") }}
        </legend>
        <div class="space-y-2">
          <label
            v-for="site in verifiedSites"
            :key="site.siteUrl"
            class="flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-secondary/40 px-3 py-3 transition-colors hover:bg-secondary has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50"
            :class="
              selectedSiteUrl === site.siteUrl
                ? 'border-primary bg-primary/10'
                : ''
            "
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate font-mono text-sm text-foreground">
                {{ site.siteUrl }}
              </span>
              <span class="mt-1 block text-xs text-muted-foreground">
                {{ named(PROPERTY_TYPE_KEYS, site.propertyType) }} ·
                {{ named(PERMISSION_KEYS, site.permissionLevel) }}
              </span>
            </span>
            <input
              :checked="selectedSiteUrl === site.siteUrl"
              type="radio"
              name="siteUrl"
              :value="site.siteUrl"
              class="size-4 shrink-0 accent-primary"
              @change="$emit('update:selectedSiteUrl', site.siteUrl)"
            />
          </label>
        </div>
      </fieldset>

      <div class="space-y-2">
        <div class="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <label id="backfill-months-before" for="backfill-months">
            {{ $t("gscSelect.monthsBefore") }}
          </label>
          <div class="w-20">
            <Input
              id="backfill-months"
              :model-value="backfillMonths"
              type="number"
              min="1"
              :max="GSC_BACKFILL_MAX_MONTHS"
              aria-labelledby="backfill-months-before backfill-months-after"
              aria-describedby="backfill-months-hint"
              @update:model-value="
                $emit('update:backfillMonths', Number($event))
              "
            />
          </div>
          <label id="backfill-months-after" for="backfill-months">
            {{ $t("gscSelect.monthsAfter") }}
          </label>
        </div>
        <p id="backfill-months-hint" class="text-xs text-muted-foreground">
          {{ $t("gscSelect.monthsHint") }}
        </p>
      </div>

      <div class="flex justify-end">
        <Button type="submit" :loading="loading">
          {{ $t("gscSelect.submit") }}
        </Button>
      </div>
    </form>
  </div>
</template>
