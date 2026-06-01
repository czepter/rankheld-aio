<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { sitemaps } = await useProjectData(projectId);

const statusConfig = {
  ok: {
    label: "OK",
    classes:
      "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]",
  },
  warn: {
    label: "Warning",
    classes:
      "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]",
  },
  error: {
    label: "Error",
    classes:
      "text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]",
  },
};
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Sitemaps</h1>
      <Button
        class="bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
        size="sm"
      >
        <Icon name="lucide:plus" class="size-3.5 mr-1" />
        Submit sitemap
      </Button>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">Submitted</th>
            <th class="text-right px-5 py-3 font-medium">Discovered</th>
            <th class="text-right px-5 py-3 font-medium">Indexed</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="s in sitemaps"
            :key="s.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ s.url }}
            </td>
            <td
              class="px-5 py-2.5 text-right text-[13px] text-muted-foreground"
            >
              {{ s.submitted }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ s.discovered }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ s.indexed }}
            </td>
            <td class="px-5 py-2.5 text-center">
              <span
                :class="[
                  'inline-flex items-center px-2 py-0.5 rounded-sm border text-xs font-medium',
                  statusConfig[s.status].classes,
                ]"
              >
                {{ statusConfig[s.status].label }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
