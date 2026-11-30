<!--
  Five numbers side by side in one card, with a hairline between neighbours.
  Every cell has a left border; the list is pulled out of its clipping box by
  one border and one padding, so the first column of every row shows neither.
  A half-filled row therefore leaves plain card behind.
-->
<template>
  <RhCard>
    <div class="overflow-hidden">
      <dl
        class="-mr-3.5 -ml-[15px] grid grid-cols-2 gap-y-6 md:-mr-[22px] md:-ml-[23px] md:grid-cols-3 xl:grid-cols-5 [&>*]:border-l [&>*]:border-line [&>*]:px-3.5 [&>*]:py-0.5 md:[&>*]:px-[22px] [&_[data-kpi-change]]:whitespace-normal"
      >
        <slot />
      </dl>
    </div>
  </RhCard>
</template>
