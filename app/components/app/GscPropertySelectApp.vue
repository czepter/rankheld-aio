<script setup lang="ts">
type GscSite = {
  siteUrl: string;
  permissionLevel: string;
  propertyType: string;
  verified: boolean;
};

defineProps<{
  backfillMonths: number;
  crumbs: Array<{ label: string; to?: string }>;
  error: unknown;
  loading: boolean;
  pending: boolean;
  returnPath: string;
  selectedSiteUrl: string;
  verifiedSites: GscSite[];
}>();

defineEmits<{
  submit: [];
  "update:backfillMonths": [value: number];
  "update:selectedSiteUrl": [value: string];
}>();
</script>

<template>
  <div class="prototype-screen min-w-0 overflow-hidden">
    <AppPrototypePageHeader title="GSC-Property auswählen" :crumbs="crumbs" />

    <section class="prototype-content w-full max-w-3xl space-y-4">
      <div class="prototype-card min-w-0 overflow-hidden p-5">
        <div class="mb-4 flex min-w-0 items-center justify-between gap-3">
          <div class="min-w-0">
            <h1 class="text-base font-semibold text-foreground">
              Search Console Property
            </h1>
            <p class="mt-1 text-sm text-muted-foreground">
              Wähle die Property, die mit diesem Projekt synchronisiert werden
              soll.
            </p>
          </div>
          <NuxtLink
            :to="returnPath"
            class="shrink-0 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Abbrechen
          </NuxtLink>
        </div>

        <div v-if="pending" class="py-8 text-sm text-muted-foreground">
          Properties werden geladen...
        </div>

        <div v-else-if="error" class="py-8 text-sm text-destructive">
          Properties konnten nicht geladen werden.
        </div>

        <div
          v-else-if="!verifiedSites.length"
          class="py-8 text-sm text-muted-foreground"
        >
          In diesem Google-Konto wurden keine verifizierten Search Console
          Properties gefunden.
        </div>

        <form v-else class="space-y-5" @submit.prevent="$emit('submit')">
          <div class="space-y-2">
            <label class="text-xs font-medium uppercase text-muted-foreground">
              Property
            </label>
            <div class="space-y-2">
              <label
                v-for="site in verifiedSites"
                :key="site.siteUrl"
                class="flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-secondary/40 px-3 py-3 transition-colors hover:bg-secondary"
                :class="
                  selectedSiteUrl === site.siteUrl
                    ? 'border-primary bg-primary/10'
                    : ''
                "
              >
                <span class="min-w-0 flex-1">
                  <span
                    class="block truncate font-mono text-sm text-foreground"
                  >
                    {{ site.siteUrl }}
                  </span>
                  <span class="mt-1 block text-xs text-muted-foreground">
                    {{ site.propertyType }} · {{ site.permissionLevel }}
                  </span>
                </span>
                <input
                  :checked="selectedSiteUrl === site.siteUrl"
                  type="radio"
                  name="siteUrl"
                  :value="site.siteUrl"
                  class="size-4 accent-primary"
                  @change="$emit('update:selectedSiteUrl', site.siteUrl)"
                />
              </label>
            </div>
          </div>

          <div class="max-w-40 space-y-2">
            <label
              for="backfill-months"
              class="text-xs font-medium uppercase text-muted-foreground"
            >
              Backfill Monate
            </label>
            <Input
              id="backfill-months"
              :model-value="backfillMonths"
              type="number"
              min="1"
              max="16"
              @update:model-value="
                $emit('update:backfillMonths', Number($event))
              "
            />
          </div>

          <div class="flex justify-end">
            <Button type="submit" :loading="loading"> Sync starten </Button>
          </div>
        </form>
      </div>
    </section>
  </div>
</template>
