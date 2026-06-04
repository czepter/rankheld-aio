<script setup lang="ts">
const values = [
  112, 116, 109, 121, 118, 126, 132, 124, 139, 133, 146, 141, 152, 148, 158,
  151, 164, 160, 172, 166, 178, 171, 184, 179, 191, 185, 197, 190, 204, 197,
  211, 204, 218, 209, 224, 216, 231, 222, 238, 229, 244, 236, 251, 242, 258,
  247, 265, 255, 272, 260,
];
const width = 920;
const height = 260;
const padding = 28;
const minValue = Math.min(...values);
const maxValue = Math.max(...values);
const range = maxValue - minValue || 1;
const step = (width - padding * 2) / (values.length - 1);

const points = values
  .map((value, index) => {
    const x = padding + index * step;
    const y =
      height - padding - ((value - minValue) / range) * (height - padding * 2);

    return `${x.toFixed(1)},${y.toFixed(1)}`;
  })
  .join(" ");

const annotationVisible = ref(false);
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <div
      class="flex items-center justify-between border-b border-border px-4 py-3"
    >
      <h2 class="text-sm font-semibold">Suchklicks</h2>
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <span>1. Mrz - 28. Mai 2025</span>
        <Button
          variant="outline"
          size="sm"
          class="h-7 text-xs"
          :aria-pressed="annotationVisible"
          @click="annotationVisible = !annotationVisible"
        >
          <Icon name="lucide:plus" class="size-3" aria-hidden="true" />
          {{ annotationVisible ? "Ausblenden" : "Annotation" }}
        </Button>
      </div>
    </div>
    <div class="px-5 pb-2 pt-5">
      <svg
        class="h-[260px] w-full"
        :viewBox="`0 0 ${width} ${height}`"
        role="img"
        aria-label="Trend chart"
      >
        <line
          v-for="y in [48, 88, 128, 168, 208]"
          :key="y"
          :x1="padding"
          :x2="width - padding"
          :y1="y"
          :y2="y"
          stroke="currentColor"
          class="text-border"
          stroke-width="1"
        />
        <polyline
          :points="points"
          fill="none"
          stroke="#faff69"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2.5"
        />
        <g v-if="annotationVisible">
          <line
            x1="650"
            x2="650"
            :y1="padding"
            :y2="height - padding"
            stroke="#faff69"
            stroke-dasharray="4 5"
            stroke-width="1.5"
          />
          <text
            x="660"
            y="52"
            fill="currentColor"
            class="text-[11px] text-muted-foreground"
          >
            Sync
          </text>
        </g>
      </svg>
      <div
        class="-mt-4 grid grid-cols-3 px-7 font-mono text-[11px] text-muted-foreground"
      >
        <span>Mär</span>
        <span class="text-center">Apr</span>
        <span class="text-right">Mai</span>
      </div>
    </div>
  </div>
</template>
