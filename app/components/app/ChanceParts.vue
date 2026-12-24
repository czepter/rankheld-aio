<script setup lang="ts">
/*
 * The calculation behind a score: each part with what was measured and its
 * place among all rows. A table where it fits, blocks on a phone.
 */
import {
  CHANGE_CLASS,
  PART_CLASS,
  type ScorePart,
} from "~/utils/search-chances";

defineProps<{ parts: ScorePart[]; rankHeading: string }>();
</script>

<template>
  <div>
    <table class="hidden w-full border-collapse text-[13.5px] md:table">
      <thead>
        <tr class="border-b border-line text-left text-fg-2">
          <th class="pr-3 pb-2.5 font-medium">{{ $t("chances.part") }}</th>
          <th class="pr-3 pb-2.5 font-medium">{{ $t("chances.measured") }}</th>
          <th class="pb-2.5 font-medium">{{ rankHeading }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="part in parts"
          :key="part.key"
          class="border-b border-line-soft last:border-b-0 align-top"
        >
          <th
            class="py-2.5 pr-3 text-left font-medium whitespace-nowrap text-fg"
          >
            <span
              class="mr-2 inline-block size-2.5 rounded-[3px]"
              :class="PART_CLASS[part.key]"
              aria-hidden="true"
            />{{ part.name }}
          </th>
          <td
            class="py-2.5 pr-3"
            :class="part.missing ? 'text-fg-3' : 'text-fg'"
          >
            {{ part.measure }}
            <span
              v-if="part.change"
              class="whitespace-nowrap"
              :class="CHANGE_CLASS[part.change.tone]"
              >{{ part.change.text }}</span
            >
          </td>
          <td class="py-2.5" :class="part.rank ? 'text-fg' : 'text-fg-3'">
            {{ part.rank ?? $t("chances.rank.none") }}
          </td>
        </tr>
      </tbody>
    </table>

    <ul class="space-y-3 md:hidden">
      <li v-for="part in parts" :key="part.key" class="text-sm">
        <p class="font-medium text-fg">
          <span
            class="mr-2 inline-block size-2.5 rounded-[3px]"
            :class="PART_CLASS[part.key]"
            aria-hidden="true"
          />{{ part.name }}
        </p>
        <p class="mt-0.5" :class="part.missing ? 'text-fg-3' : 'text-fg-2'">
          {{ part.measure }}
          <span v-if="part.change" :class="CHANGE_CLASS[part.change.tone]">{{
            part.change.text
          }}</span
          ><template v-if="part.rank">, {{ part.rank }}</template>
        </p>
      </li>
    </ul>
  </div>
</template>
