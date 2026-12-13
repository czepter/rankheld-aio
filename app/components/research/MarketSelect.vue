<script setup lang="ts">
/* "Markt Deutschland · Deutsch": the location and language of a search. */
const locationCode = defineModel<number>("locationCode", { required: true });
const languageCode = defineModel<string>("languageCode", { required: true });
defineProps<{
  label: string;
  /** Spans its column, as a form field. */
  block?: boolean;
}>();
const open = defineModel<boolean>("open", { default: false });

const { t } = useI18n();
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[34px] cursor-pointer items-center gap-2 rounded-md bg-raised px-3 text-[13.5px] whitespace-nowrap text-fg hover:bg-btn-hover"
        :class="block ? 'w-full justify-between' : ''"
        data-market-select
      >
        <span class="truncate">
          <span v-if="!block" class="mr-2 text-fg-3">{{
            t("research.shared.market")
          }}</span
          >{{ label }}
        </span>
        <Icon
          name="lucide:chevron-down"
          class="size-3.5 shrink-0 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-80">
      <Suspense>
        <AppSerpLocationPicker
          :location-code="locationCode"
          :language-code="languageCode"
          @update:location-code="(v: number | null) => v && (locationCode = v)"
          @update:language-code="(v: string | null) => v && (languageCode = v)"
        />
      </Suspense>
    </PopoverContent>
  </Popover>
</template>
