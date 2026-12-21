<script setup lang="ts">
/* What else can be done with a sitemap, behind one button. */
defineProps<{
  /** Accessible name; says which sitemap. */
  label: string;
  ignored?: boolean;
  disabled?: boolean;
  /** Offer to open the sitemap; off on its own page. */
  openable?: boolean;
}>();
defineEmits<{
  open: [];
  refresh: [];
  ignore: [];
  unignore: [];
  remove: [];
}>();
</script>

<template>
  <!-- Keys and clicks here must not reach a row that opens the sitemap. -->
  <span
    class="inline-block"
    @click.stop
    @keydown.enter.stop
    @keydown.space.stop
  >
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button
          type="button"
          class="grid size-[34px] cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-btn-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          :aria-label="label"
          :title="label"
          :disabled="disabled"
        >
          <Icon name="lucide:ellipsis" class="size-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="min-w-48">
        <DropdownMenuItem v-if="openable" @select="$emit('open')">
          {{ $t("detail.sitemap.actions.open") }}
        </DropdownMenuItem>
        <AppCapabilityGate capability="project.write">
          <DropdownMenuItem v-if="!ignored" @select="$emit('refresh')">
            {{ $t("detail.sitemap.actions.refresh") }}
          </DropdownMenuItem>
          <DropdownMenuItem v-if="!ignored" @select="$emit('ignore')">
            {{ $t("detail.sitemap.actions.ignore") }}
          </DropdownMenuItem>
          <DropdownMenuItem v-else @select="$emit('unignore')">
            {{ $t("detail.sitemap.actions.unignore") }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            class="text-red focus:text-red"
            @select="$emit('remove')"
          >
            {{ $t("detail.sitemap.actions.remove") }}
          </DropdownMenuItem>
        </AppCapabilityGate>
      </DropdownMenuContent>
    </DropdownMenu>
  </span>
</template>
