<script setup lang="ts">
import { initialsOf, type Member } from "~/utils/members";
import type {
  MemberRole,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

/*
 * Everyone in a property or a team. Only the owner gets controls: a role to
 * change and a menu per row. Editors and viewers read the list. Somebody who is
 * in a property through its team alone has no row here to change.
 */
withDefaults(
  defineProps<{
    members: Member[];
    myRole: ProjectRole;
    /** The member whose role is being saved. */
    savingCuid?: string | null;
    /** Said at entries marked `viaTeam`. */
    teamLabel?: string;
    /** Whether a member can be made the owner. */
    transferable?: boolean;
    /** The owner's own menu: the way out they do not have, and why. */
    leaveLabel?: string;
    ownerStays?: string;
  }>(),
  {
    savingCuid: null,
    teamLabel: "",
    transferable: true,
    leaveLabel: "",
    ownerStays: "",
  },
);

const emit = defineEmits<{
  role: [member: Member, role: MemberRole];
  remove: [member: Member];
  transfer: [member: Member];
}>();

const { t } = useI18n();
const nameOf = (member: Member) => member.name || member.email;
</script>

<template>
  <ul class="divide-y divide-line-soft" data-member-rows>
    <li
      v-for="member in members"
      :key="member.cuid ?? member.email"
      class="grid grid-cols-[32px_minmax(0,1fr)_44px] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[32px_minmax(0,1fr)_150px_44px]"
      data-member-row
    >
      <span
        class="row-span-2 flex size-8 items-center justify-center self-start rounded-full bg-raised text-[11px] font-semibold text-fg-2 sm:row-span-1 sm:self-center"
        aria-hidden="true"
      >
        {{ initialsOf(member.name, member.email) }}
      </span>

      <div class="min-w-0">
        <p class="flex items-center gap-2 text-[14.5px] text-fg">
          <span class="truncate">{{ nameOf(member) }}</span>
          <RhChip v-if="member.isSelf">{{ t("members.you") }}</RhChip>
        </p>
        <p v-if="member.name" class="truncate text-[13px] text-fg-2">
          {{ member.email }}
        </p>
        <p v-if="member.viaTeam" class="text-[13px] wrap-anywhere text-fg-2">
          {{ teamLabel }}
        </p>
      </div>

      <div class="col-start-2 row-start-2 sm:col-start-3 sm:row-start-1">
        <Select
          v-if="myRole === 'owner' && member.cuid"
          :model-value="member.directRole ?? member.role"
          :disabled="savingCuid === member.cuid"
          @update:model-value="
            (value) => emit('role', member, value as MemberRole)
          "
        >
          <SelectTrigger
            class="w-[150px] max-sm:min-h-11"
            :data-member-role="member.cuid"
            :aria-label="t('members.roleOf', { name: nameOf(member) })"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="editor">
              {{ t("access.role.editor") }}
            </SelectItem>
            <SelectItem value="viewer">
              {{ t("access.role.viewer") }}
            </SelectItem>
          </SelectContent>
        </Select>
        <span v-else class="text-[14px] text-fg-2">
          {{ t(`access.role.${member.role}`) }}
        </span>
        <!-- The team gives more than the row says: the higher role counts. -->
        <p
          v-if="
            myRole === 'owner' &&
            member.cuid &&
            member.directRole &&
            member.directRole !== member.role
          "
          class="mt-1 text-[12.5px] text-fg-2"
        >
          {{
            t("members.effectiveRole", {
              role: t(`access.role.${member.role}`),
            })
          }}
        </p>
      </div>

      <div
        class="col-start-3 row-start-1 flex justify-end sm:col-start-4"
        data-member-actions
      >
        <!-- The owner's own row carries the reason why they cannot go. -->
        <DropdownMenu
          v-if="myRole === 'owner' && (member.cuid || member.role === 'owner')"
        >
          <DropdownMenuTrigger as-child>
            <button
              type="button"
              class="flex size-9 cursor-pointer items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg max-sm:size-11"
              :aria-label="t('members.actionsFor', { name: nameOf(member) })"
              :data-member-actions="member.cuid"
            >
              <Icon name="lucide:ellipsis" class="size-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="max-w-72">
            <DropdownMenuItem
              v-if="member.cuid && transferable"
              class="max-md:min-h-11"
              @select="emit('transfer', member)"
            >
              {{ t("members.transfer", { name: nameOf(member) }) }}
            </DropdownMenuItem>
            <DropdownMenuSeparator v-if="member.cuid && transferable" />
            <DropdownMenuItem
              v-if="member.cuid"
              variant="destructive"
              class="max-md:min-h-11"
              @select="emit('remove', member)"
            >
              {{ t("members.remove", { name: nameOf(member) }) }}
            </DropdownMenuItem>
            <DropdownMenuItem
              v-else
              aria-disabled="true"
              class="flex-col items-start gap-1 text-fg-2"
              @select="(event: Event) => event.preventDefault()"
            >
              <span>{{ leaveLabel || t("members.leaveItem") }}</span>
              <span class="text-[12.5px]">{{
                ownerStays || t("members.ownerStays")
              }}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  </ul>
</template>
