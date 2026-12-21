<script setup lang="ts">
/* What else can be done with a run, behind one button. */
defineProps<{
  /** Accessible name; says which run. */
  label: string;
  active?: boolean;
  disabled?: boolean;
  /** Offer to open the run; off on its own page. */
  openable?: boolean;
  /** Off where a button of its own does it. */
  rerunnable?: boolean;
}>();
defineEmits<{ open: []; rerun: []; cancel: []; remove: [] }>();
</script>

<template>
  <!-- Keys and clicks here must not reach a row that opens the run. -->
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
          {{ $t("audit.menu.open") }}
        </DropdownMenuItem>
        <AppCapabilityGate capability="project.write">
          <DropdownMenuItem v-if="active" @select="$emit('cancel')">
            {{ $t("detail.common.cancel") }}
          </DropdownMenuItem>
          <DropdownMenuItem
            v-if="!active && rerunnable"
            @select="$emit('rerun')"
          >
            {{ $t("audit.run.rerun") }}
          </DropdownMenuItem>
          <DropdownMenuItem
            class="text-red focus:text-red"
            @select="$emit('remove')"
          >
            {{ $t("audit.delete") }}
          </DropdownMenuItem>
        </AppCapabilityGate>
      </DropdownMenuContent>
    </DropdownMenu>
  </span>
</template>
