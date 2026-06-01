<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { pages } = await useProjectData(projectId);

const search = ref("");
const filtered = computed(() =>
  search.value
    ? pages.value.filter((p) =>
        p.url.toLowerCase().includes(search.value.toLowerCase()),
      )
    : pages.value,
);
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Pages</h1>
      <div class="relative">
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
        />
        <input
          v-model="search"
          type="text"
          placeholder="Filter pages…"
          class="pl-8 pr-3 py-1.5 text-sm bg-secondary border border-border rounded-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary w-60"
        />
      </div>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="p in filtered"
            :key="p.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
            @click="
                navigateTo(
                  `/project/${projectId}/pages/${encodeURIComponent(p.url)}`,
                )
              "
          >
            <td
              class="px-5 py-2.5 font-mono text-[13px] text-primary/80 hover:text-primary max-w-xs truncate"
            >
              {{ p.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ p.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.position }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
