<script setup lang="ts">
/* Loading, failed, not there and nothing yet are four different answers. */
withDefaults(
  defineProps<{
    kind: "loading" | "error" | "notfound" | "empty";
    message?: string;
    linkTo?: string;
    linkLabel?: string;
    /** Inside a section of the page, without a card of its own. */
    compact?: boolean;
  }>(),
  {
    message: undefined,
    linkTo: undefined,
    linkLabel: undefined,
    compact: false,
  },
);

defineEmits<{ retry: [] }>();
</script>

<template>
  <div
    class="min-w-0 text-sm text-fg-2"
    :class="compact ? 'py-3' : 'rounded-xl bg-card px-[22px] py-5 shadow-card'"
    :role="
      kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined
    "
  >
    <p>
      {{
        message ??
        (kind === "loading"
          ? $t("detail.common.loading")
          : $t("detail.common.loadError"))
      }}
    </p>
    <RhButton
      v-if="kind === 'error'"
      variant="secondary"
      class="mt-3"
      @click="$emit('retry')"
    >
      {{ $t("detail.common.retry") }}
    </RhButton>
    <p v-if="linkTo" class="mt-3">
      <NuxtLink :to="linkTo" class="rh-link">{{ linkLabel }}</NuxtLink>
    </p>
    <slot />
  </div>
</template>
