<!-- The one row of filters above a list; actions stand at its right end. -->
<template>
  <div class="flex flex-wrap items-center gap-2">
    <slot />
    <div
      v-if="$slots.actions"
      class="ml-auto flex flex-wrap items-center gap-2"
    >
      <slot name="actions" />
    </div>
  </div>
</template>
