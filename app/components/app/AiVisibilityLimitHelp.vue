<script setup lang="ts">
/*
 * The way out of a monthly limit that is too low. Only instance admins may
 * change a project's limit; everyone else reads whom to ask.
 */
const { isAdmin } = useAuth();
const localePath = useLocalePath();
</script>

<template>
  <RhButton
    v-if="isAdmin"
    variant="secondary"
    :to="localePath('/admin/dataforseo')"
    data-change-limit
  >
    {{ $t("aiVisibility.notes.changeLimit") }}
  </RhButton>
  <p v-else class="text-[13.5px] text-fg-2" data-ask-admin>
    {{ $t("aiVisibility.notes.askAdmin") }}
  </p>
</template>
