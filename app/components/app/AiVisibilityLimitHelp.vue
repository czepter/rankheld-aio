<script setup lang="ts">
/*
 * The way out of a spend limit that is too low. Only instance admins may
 * change a limit; everyone else reads whom to ask.
 *
 * An admin is sent where the binding limit is changed: the owner's account
 * cap in the user administration, every other limit on the provider page.
 * Which limit binds and whose account it is comes from the project's spend
 * answer, which carries it for admins only (`adminLimit`). `limit` names it
 * where the caller already knows; on the account's own page the owner is the
 * signed-in admin.
 */
import { computed } from "vue";

const props = defineProps<{ limit?: "account" | "project" }>();

const { isAdmin, user } = useAuth();
const localePath = useLocalePath();

/* Read only for an admin: nobody else gets the field, nor needs the request. */
const projectId = isAdmin.value
  ? (useRoute().params.project as string | undefined)
  : undefined;
const spend = projectId ? useProjectSpend(projectId).data : null;

const target = computed(() => {
  const admin = spend?.value?.adminLimit;
  const binding = props.limit ?? admin?.binding ?? null;
  const owner = projectId ? admin?.ownerId : user?.value?.id;
  return binding === "account" && owner
    ? `/admin/users/${encodeURIComponent(owner)}`
    : "/admin/dataforseo";
});
</script>

<template>
  <RhButton
    v-if="isAdmin"
    variant="secondary"
    :to="localePath(target)"
    data-change-limit
  >
    {{ $t("aiVisibility.notes.changeLimit") }}
  </RhButton>
  <p v-else class="text-[13.5px] text-fg-2" data-ask-admin>
    {{ $t("aiVisibility.notes.askAdmin") }}
  </p>
</template>
