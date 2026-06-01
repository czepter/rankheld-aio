<template>
  <div
    class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2"
  >
    <div class="flex flex-wrap items-center gap-2">
      <slot name="filters" />
    </div>
    <div class="flex items-center gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>
