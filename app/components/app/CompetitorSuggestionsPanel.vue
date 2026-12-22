<script setup lang="ts">
type Suggestion = {
  domain: string;
  occurrenceCount: number;
  totalKeywordCount: number;
  avgPosition: number | null;
  kind: "site" | "directory";
};

const VISIBLE_SUGGESTIONS = 5;

const props = defineProps<{
  open: boolean;
  suggestions: Suggestion[];
  /** The paid search for competitors beyond the tracked keywords. */
  findHref?: string;
}>();
defineEmits<{
  "update:open": [value: boolean];
  add: [domain: string];
  decline: [domain: string];
}>();

const expanded = ref(false);

const visible = computed(() =>
  expanded.value
    ? props.suggestions
    : props.suggestions.slice(0, VISIBLE_SUGGESTIONS),
);

const hiddenCount = computed(() =>
  Math.max(0, props.suggestions.length - VISIBLE_SUGGESTIONS),
);
</script>

<template>
  <Sheet :open="open" @update:open="$emit('update:open', $event)">
    <SheetContent
      side="right"
      class="w-[380px] gap-0 overflow-y-auto sm:max-w-[380px]"
    >
      <SheetHeader>
        <SheetTitle>{{ $t("serp.competitors.suggestions.title") }}</SheetTitle>
        <SheetDescription>{{
          $t("serp.competitors.suggestions.description")
        }}</SheetDescription>
        <div v-if="findHref" class="mt-1">
          <RhButton variant="secondary" :to="findHref">
            <Icon name="lucide:search" class="size-3.5" aria-hidden="true" />
            {{ $t("research.competitors.findMore") }}
          </RhButton>
        </div>
      </SheetHeader>

      <div class="px-4 pb-4">
        <ul class="divide-y divide-border">
          <li
            v-for="suggestion in visible"
            :key="suggestion.domain"
            class="flex items-center gap-2 py-2.5"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm">{{ suggestion.domain }}</p>
              <p class="text-[11px] tabular-nums text-muted-foreground">
                {{
                  $t("serp.competitors.suggestions.occurrence", {
                    count: suggestion.occurrenceCount,
                    total: suggestion.totalKeywordCount,
                  })
                }}
                ·
                {{
                  $t("serp.competitors.suggestions.avgPosition", {
                    value: suggestion.avgPosition ?? "—",
                  })
                }}
                <span
                  v-if="suggestion.kind === 'directory'"
                  class="text-foreground"
                >
                  · {{ $t("serp.competitors.suggestions.directory") }}
                </span>
              </p>
            </div>
            <AppCapabilityGate capability="project.write">
              <Button
                variant="outline"
                size="sm"
                @click="$emit('add', suggestion.domain)"
              >
                {{ $t("serp.competitors.suggestions.track") }}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                :aria-label="$t('serp.competitors.decline')"
                @click="$emit('decline', suggestion.domain)"
              >
                ×
              </Button>
            </AppCapabilityGate>
          </li>
        </ul>

        <Button
          v-if="!expanded && hiddenCount > 0"
          variant="ghost"
          size="sm"
          class="mt-2 w-full"
          @click="expanded = true"
        >
          {{
            $t("serp.competitors.suggestions.showMore", { count: hiddenCount })
          }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
